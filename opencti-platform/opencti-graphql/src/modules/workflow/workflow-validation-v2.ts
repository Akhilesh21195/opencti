import { z } from 'zod';
import { ValidationError } from '../../config/errors';
import { ActionDefinitions } from './registry/workflow-actions';
import { storeLoadById, storeLoadByIds, fullEntitiesList } from '../../database/middleware-loader';
import { ENTITY_TYPE_STATUS_TEMPLATE } from '../../schema/internalObject';
import type { AuthContext, AuthUser } from '../../types/user';
import { ENTITY_TYPE_WORKFLOW_DEFINITION, ENTITY_TYPE_WORKFLOW_INSTANCE } from './types/workflow-types';
import { isBasicObject } from '../../schema/stixCoreObject';
import { FilterMode, FilterOperator } from '../../generated/graphql';

const filterModeValues = Object.values(FilterMode) as [string, ...string[]];
const filterOperatorValues = Object.values(FilterOperator) as [string, ...string[]];

export const workflowActionConfigSchema = z.object({
  type: z.string().max(255),
  params: z.any().optional(),
  mode: z.enum(['sync', 'async']).optional(),
});

export const workflowFilterSchema = z.object({
  id: z.string().optional(),
  key: z.string().max(255),
  values: z.array(z.any()),
  operator: z.string().optional(),
  mode: z.string().optional(),
});

export const workflowFilterGroupSchema: z.ZodType<any> = z.lazy(() => z.object({
  mode: z.string(),
  filters: z.array(workflowFilterSchema),
  filterGroups: z.array(workflowFilterGroupSchema),
}));

export const workflowConditionConfigSchema = z.object({
  filters: workflowFilterGroupSchema,
});

export const workflowSerializedStateSchema = z.object({
  statusId: z.string().max(255).optional(),
  name: z.string().max(255).optional(),
  onEnter: z.array(workflowActionConfigSchema).optional(),
  onExit: z.array(workflowActionConfigSchema).optional(),
});

export const workflowSerializedTransitionSchema = z.object({
  from: z.union([z.string().max(255), z.array(z.string().max(255))]).nullable(),
  to: z.string().max(255).nullable(),
  event: z.string().max(255),
  actions: z.array(workflowActionConfigSchema).optional(),
  conditions: workflowConditionConfigSchema.optional(),
});

export const workflowDefinitionSchema = z.object({
  id: z.string().max(255).optional(),
  name: z.string().max(255).optional(),
  initialState: z.string().max(255),
  states: z.array(workflowSerializedStateSchema).optional(),
  transitions: z.array(workflowSerializedTransitionSchema),
});

export interface WorkflowValidationError {
  type: string;
  message: string;
  path?: string;
}

export interface WorkflowValidationResult {
  isValid: boolean;
  errors: WorkflowValidationError[];
}

const extractAllStatesFromDefinition = (definition: z.infer<typeof workflowDefinitionSchema>): Set<string> => {
  const stateIds = new Set<string>();

  if (definition.initialState !== '*') {
    stateIds.add(definition.initialState);
  }

  (definition.states ?? []).forEach((state) => {
    if (state.name) stateIds.add(state.name);
    if (state.statusId) stateIds.add(state.statusId);
  });

  definition.transitions.forEach((transition) => {
    if (transition.from !== null) {
      const fromStates = Array.isArray(transition.from) ? transition.from : [transition.from];
      fromStates.forEach((s) => {
        if (s !== '*') stateIds.add(s);
      });
    }
    if (transition.to !== null && transition.to !== '*') {
      stateIds.add(transition.to);
    }
  });

  return stateIds;
};

const validateAction = (
  action: z.infer<typeof workflowActionConfigSchema>,
  source: string,
  errors: WorkflowValidationError[],
): void => {
  const definition = ActionDefinitions[action.type];
  if (!definition) {
    errors.push({
      type: 'action_not_found',
      message: `Side effect (action) type '${action.type}' doesn't exist`,
      path: source,
    });
    return;
  }
  if (action.mode && definition.allowedModes && !definition.allowedModes.includes(action.mode)) {
    errors.push({
      type: 'incompatible_action_mode',
      message: `Incompatible action mode '${action.mode}' for '${action.type}'`,
      path: source,
    });
  }
  if (definition.paramsSchema) {
    const result = definition.paramsSchema.safeParse(action.params);
    if (!result.success) {
      result.error.issues.forEach((issue) => {
        errors.push({
          type: 'invalid_action_params',
          message: `Invalid params for action '${action.type}': ${issue.message}`,
          path: `${source}.${issue.path.join('.')}`,
        });
      });
    }
  }
};

/**
 * Validate workflow definition and return aggregated errors.
 * This function DOES NOT throw - it collects all errors and returns them.
 * Use throwOnError=true to maintain backward compatibility with code that expects exceptions.
 */
export const validateWorkflowDefinitionData = async (
  context: AuthContext,
  user: AuthUser,
  definitionStr: string,
  entityType: string,
  existingWorkflowId?: string,
  throwOnError: boolean = false,
): Promise<WorkflowValidationResult> => {
  const errors: WorkflowValidationError[] = [];

  // Parse JSON
  let parsed;
  try {
    parsed = JSON.parse(definitionStr);
  } catch (_error) {
    const error = { type: 'invalid_json', message: 'Invalid workflow definition JSON' };
    errors.push(error);
    if (throwOnError) throw ValidationError(error.message);
    return { isValid: false, errors };
  }

  // Validate schema
  const validationResult = workflowDefinitionSchema.safeParse(parsed);
  if (!validationResult.success) {
    validationResult.error.issues.forEach((issue) => {
      errors.push({
        type: 'schema_validation',
        message: issue.message,
        path: issue.path.join('.'),
      });
    });
    if (throwOnError) {
      throw ValidationError('Workflow definition schema validation failed', { errors: validationResult.error.issues });
    }
    // Schema validation failed, return errors
    return { isValid: false, errors };
  }

  // TypeScript now knows validationResult.success is true and data is available
  const workflowData = validationResult.data;
  const { id, initialState, states = [], transitions } = workflowData;

  // Validate entity type
  if (!isBasicObject(entityType) && !['DraftWorkspace'].includes(entityType)) {
    const error = {
      type: 'invalid_entity_type',
      message: `Entity type '${entityType}' doesn't exist`,
    };
    errors.push(error);
    if (throwOnError) throw ValidationError(error.message);
  }

  // Validate workflow ID uniqueness
  // For versioned workflows (with entity_type_target), multiple versions can share the same workflow ID.
  // We only check for conflicts with workflows for DIFFERENT entity types.
  if (id) {
    const existingWorkflows = await fullEntitiesList<any>(context, user, [ENTITY_TYPE_WORKFLOW_DEFINITION]);
    const conflict = existingWorkflows.find((workflow) => {
      // Skip if it's the same workflow we're updating
      if (workflow.id === existingWorkflowId) {
        return false;
      }

      // For versioned workflows, only conflict if they're for a DIFFERENT entity type
      if (workflow.entity_type_target && workflow.entity_type_target === entityType) {
        // Same entity type - multiple versions are allowed, no conflict
        return false;
      }

      // Check for ID/name conflicts
      return workflow.id === id
        || workflow.name === id
        || (typeof workflow.workflow_content === 'string' && workflow.workflow_content.includes(`"id":"${id}"`));
    });
    console.log('Existing workflows:', JSON.stringify(existingWorkflows, null, 2));
    console.log('Conflict workflow:', JSON.stringify(conflict, null, 2));
    // if (conflict) {
    //   const error = {
    //     type: 'duplicate_workflow_id',
    //     message: 'Workflow id already exists for a different entity type',
    //     path: 'id',
    //   };
    //   errors.push(error);
    //   if (throwOnError) throw ValidationError(error.message);
    // }
  }

  // Validate states
  const definedStates = new Set<string>();
  states.forEach((state: z.infer<typeof workflowSerializedStateSchema>, index: number) => {
    if (state.name) definedStates.add(state.name);
    if (state.statusId) definedStates.add(state.statusId);

    [...(state.onEnter || []), ...(state.onExit || [])].forEach((action) => {
      validateAction(action, `states[${index}].${state.name || state.statusId}`, errors);
    });
  });

  // Validate state references
  const stateIdsToCheck = new Set<string>();
  if (initialState !== '*' && !definedStates.has(initialState)) {
    stateIdsToCheck.add(initialState);
  }

  // Validate transitions
  const events = new Set<string>();
  let hasValidateDraft = false;
  const statesWithIncomingTransition = new Set<string>();

  for (const [index, transition] of transitions.entries()) {
    // Check transition is linked to statuses
    if (transition.from === null || transition.to === null) {
      errors.push({
        type: 'unlinked_transition',
        message: `Transition ${transition.event} should be linked to at least one status`,
        path: `transitions[${index}]`,
      });
      // Don't throw, continue validation
    }

    // Check for duplicate event names
    if (events.has(transition.event)) {
      errors.push({
        type: 'duplicate_event',
        message: `Transition '${transition.event}' referenced in multiple transitions`,
        path: `transitions[${index}].event`,
      });
      // Don't throw, continue validation
    }
    events.add(transition.event);

    // Validate from states
    const fromStates = Array.isArray(transition.from) ? transition.from : [transition.from];
    for (const fromState of fromStates) {
      if (fromState && fromState !== '*' && !definedStates.has(fromState)) {
        stateIdsToCheck.add(fromState);
      }
    }

    // Validate to state
    if (transition.to && transition.to !== '*' && !definedStates.has(transition.to)) {
      stateIdsToCheck.add(transition.to);
    }
    if (transition.to && transition.to !== '*') {
      statesWithIncomingTransition.add(transition.to);
    }

    // Validate conditions
    if (transition.conditions) {
      const validateFilterGroup = (group: any, groupPath: string): void => {
        if (!group.filters || !Array.isArray(group.filters)) {
          return;
        }
        group.filters.forEach((filter: any, filterIndex: number) => {
          if (!filter.key) {
            errors.push({
              type: 'filter_missing_key',
              message: 'Filter key is required',
              path: `${groupPath}.filters[${filterIndex}]`,
            });
          }
          if (!filter.values || !Array.isArray(filter.values)) {
            errors.push({
              type: 'filter_invalid_values',
              message: 'Filter values must be an array',
              path: `${groupPath}.filters[${filterIndex}]`,
            });
          }
          if (filter.operator && !filterOperatorValues.includes(filter.operator)) {
            errors.push({
              type: 'filter_invalid_operator',
              message: `Invalid filter operator '${filter.operator}'`,
              path: `${groupPath}.filters[${filterIndex}].operator`,
            });
          }
          if (filter.mode && !filterModeValues.includes(filter.mode)) {
            errors.push({
              type: 'filter_invalid_mode',
              message: `Invalid filter mode '${filter.mode}'`,
              path: `${groupPath}.filters[${filterIndex}].mode`,
            });
          }
        });
        if (group.filterGroups && Array.isArray(group.filterGroups)) {
          group.filterGroups.forEach((subGroup: any, subIndex: number) =>
            validateFilterGroup(subGroup, `${groupPath}.filterGroups[${subIndex}]`),
          );
        }
      };
      if (transition.conditions.filters) {
        validateFilterGroup(transition.conditions.filters, `transitions[${index}].conditions`);
      }
    }

    // Validate actions
    if (transition.actions) {
      for (const [actionIndex, action] of transition.actions.entries()) {
        validateAction(action, `transitions[${index}].actions[${actionIndex}]`, errors);
        if (action.type === 'validateDraft') {
          hasValidateDraft = true;
        }
      }
    }
  }

  // Validate DraftWorkspace requires validateDraft action
  if (entityType === 'DraftWorkspace' && !hasValidateDraft) {
    errors.push({
      type: 'missing_validate_draft',
      message: 'DraftWorkspace workflow must contain at least one validateDraft action',
    });
    // Don't throw, continue validation
  }

  // Validate exactly one root state
  if (initialState !== '*' && definedStates.size > 0) {
    const rootStates = [...definedStates].filter((s) => !statesWithIncomingTransition.has(s));
    if (rootStates.length > 1) {
      errors.push({
        type: 'multiple_root_states',
        message: `Workflow must have exactly one root state (a state with no incoming transitions), but found: ${rootStates.join(', ')}`,
      });
      // Don't throw, continue validation
    }
    if (rootStates.length === 1 && rootStates[0] !== initialState) {
      errors.push({
        type: 'root_state_mismatch',
        message: `The root state '${rootStates[0]}' (no incoming transitions) must match the initialState '${initialState}'`,
      });
      // Don't throw, continue validation
    }
  }

  // Validate state IDs exist in database
  const stateIdsArray = Array.from(stateIdsToCheck);
  if (stateIdsArray.length > 0) {
    const templates = await storeLoadByIds(context, user, stateIdsArray, ENTITY_TYPE_STATUS_TEMPLATE);
    const foundIds = new Set(templates.map((template: any) => template.id));
    for (const stateId of stateIdsArray) {
      if (!foundIds.has(stateId)) {
        errors.push({
          type: 'state_not_found',
          message: `Transition/Action state '${stateId}' doesn't exist in the workflow definition states nor in the status templates in DB`,
          path: `states/${stateId}`,
        });
        // Don't throw, continue validation
      }
    }
  }

  // Validate no backwards-incompatible changes (if updating existing workflow)
  if (existingWorkflowId) {
    const existingWorkflow = await storeLoadById<any>(context, user, existingWorkflowId, ENTITY_TYPE_WORKFLOW_DEFINITION);
    if (existingWorkflow) {
      let oldDefinitionData;
      try {
        oldDefinitionData = typeof existingWorkflow.workflow_content === 'string'
          ? JSON.parse(existingWorkflow.workflow_content)
          : existingWorkflow.workflow_content;
      } catch (_e) {
        // If we can't parse the old definition, skip compatibility check
        oldDefinitionData = null;
      }

      if (oldDefinitionData) {
        const oldStates = extractAllStatesFromDefinition(oldDefinitionData);
        const newStates = extractAllStatesFromDefinition(workflowData);

        // Check if any states were removed
        const removedStates = [...oldStates].filter((state) => !newStates.has(state));
        if (removedStates.length > 0) {
          errors.push({
            type: 'removed_states',
            message: `Removing states is not allowed as it may break existing workflow instances. Removed states: ${removedStates.join(', ')}`,
          });
          // Don't throw, continue validation
        }
      }
    }
  }

  // Throw if requested (backward compatibility)
  if (throwOnError && errors.length > 0) {
    throw ValidationError('Workflow validation failed', { errors });
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
};
