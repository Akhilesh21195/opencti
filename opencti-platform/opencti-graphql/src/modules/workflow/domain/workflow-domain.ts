import { FunctionalError } from '../../../config/errors';
import { createEntity, createRelation, loadEntity, updateAttribute } from '../../../database/middleware';
import { fullEntitiesList, storeLoadById } from '../../../database/middleware-loader';
import { FilterMode } from '../../../generated/graphql';
import { RELATION_HAS_WORKFLOW } from '../../../schema/internalRelationship';
import type { BasicStoreEntity } from '../../../types/store';
import type { AuthContext, AuthUser } from '../../../types/user';
import { bypassDraftContext } from '../../../utils/draftContext';
import { findByType as findEntitySettingByType } from '../../entitySetting/entitySetting-domain';
import { WorkflowFactory } from '../engine/workflow-factory';
import { ENTITY_TYPE_WORKFLOW_DEFINITION, ENTITY_TYPE_WORKFLOW_INSTANCE, type TriggerResult } from '../types/workflow-types';

import { validateWorkflowDefinitionData } from '../workflow-validation-v2';

interface WorkflowInstanceStoreEntity extends BasicStoreEntity {
  currentState: string;
  history: string;
}

const getWorkflowConfig = async (context: AuthContext, user: AuthUser, targetType: string) => {
  const executionContext = bypassDraftContext(context);
  return findEntitySettingByType(executionContext, executionContext.user!, targetType);
};

const getDefinitionData = async (context: AuthContext, user: AuthUser, entitySetting: any) => {
  if (!entitySetting) return null;

  if (entitySetting.workflow_id) {
    const executionContext = bypassDraftContext(context);
    const workflowDefinitionEntity = await storeLoadById(executionContext, executionContext.user!, entitySetting.workflow_id, ENTITY_TYPE_WORKFLOW_DEFINITION) as any;
    if (workflowDefinitionEntity) {
      const workflowContent = typeof workflowDefinitionEntity.workflow_content === 'string'
        ? JSON.parse(workflowDefinitionEntity.workflow_content)
        : workflowDefinitionEntity.workflow_content;
      return { ...workflowContent, id: workflowDefinitionEntity.id, name: workflowDefinitionEntity.name };
    }
  }

  return null;
};

const findWorkflowInstanceEntity = async (
  context: AuthContext,
  user: AuthUser,
  entityId: string,
): Promise<WorkflowInstanceStoreEntity | null> => {
  // Find existing instance via entity_id attribute directly (more robust than relationship)
  const executionContext = bypassDraftContext(context);
  return await loadEntity(executionContext, executionContext.user!, [ENTITY_TYPE_WORKFLOW_INSTANCE], {
    filters: {
      mode: FilterMode.And,
      filters: [{ key: ['entity_id'], values: [entityId] }],
      filterGroups: [],
    },
  }) as WorkflowInstanceStoreEntity;
};

const initializeWorkflowInstance = async (
  context: AuthContext,
  user: AuthUser,
  entity: any,
  entitySetting: any,
  definitionData: any,
): Promise<WorkflowInstanceStoreEntity> => {
  const initialState = definitionData.initialState;
  const entityId = entity.id || entity.internal_id;
  const instanceInput = {
    entity_id: entityId,
    workflow_id: entitySetting.workflow_id || 'manual',
    currentState: initialState,
    history: JSON.stringify([{
      state: initialState,
      user_id: user.id,
      timestamp: new Date().toISOString(),
      event: 'initialization',
    }]),
  };
  const executionContext = bypassDraftContext(context);
  const executionUser = executionContext.user!;
  const instance = await createEntity(executionContext, executionUser, instanceInput, ENTITY_TYPE_WORKFLOW_INSTANCE) as WorkflowInstanceStoreEntity;

  await createRelation(executionContext, executionUser, {
    fromId: entityId,
    toId: instance.id || instance.internal_id,
    relationship_type: RELATION_HAS_WORKFLOW,
  });

  return instance;
};

/**
 * Get workflow definition for an entity type.
 */
export const getWorkflowDefinition = async (
  context: AuthContext,
  user: AuthUser,
  entityType: string,
): Promise<any> => {
  const entitySetting = await getWorkflowConfig(context, user, entityType);
  return getDefinitionData(context, user, entitySetting);
};

/**
 * Create or update workflow definition for an entity type.
 */
export const setWorkflowDefinition = async (
  context: AuthContext,
  user: AuthUser,
  entityType: string,
  definition: string,
): Promise<any> => {
  const entitySetting = await getWorkflowConfig(context, user, entityType);
  if (!entitySetting) {
    throw FunctionalError('Entity setting not found for type', { entityType });
  }

  // Validate definition is valid JSON and respect schema
  let definitionObj;
  try {
    definitionObj = JSON.parse(definition);
  } catch (_error) {
    throw FunctionalError('Invalid workflow definition JSON');
  }

  const executionContext = bypassDraftContext(context);
  const executionUser = executionContext.user!;

  // Validate the workflow definition (throws on error for backward compatibility)
  await validateWorkflowDefinitionData(
    executionContext,
    executionUser,
    definition,
    entityType,
    entitySetting.workflow_id ?? undefined,
    true, // throwOnError = true for legacy behavior
  );

  const workflowName = definitionObj.name || `Workflow for ${entityType}`;

  // 1. Check if we have an existing workflow linked
  if (entitySetting.workflow_id) {
    const existingWorkflow = await storeLoadById(executionContext, executionUser, entitySetting.workflow_id, ENTITY_TYPE_WORKFLOW_DEFINITION);
    if (existingWorkflow) {
      await updateAttribute(executionContext, executionUser, existingWorkflow.id, ENTITY_TYPE_WORKFLOW_DEFINITION, [
        { key: 'workflow_content', value: [definition] },
        { key: 'name', value: [workflowName] },
      ]);
      return entitySetting;
    }
  }

  // 2. Create the WorkflowDefinition entity
  const workflowDefinitionInput = {
    name: workflowName,
    workflow_content: definition,
  };
  const workflowDefinition = await createEntity(executionContext, executionUser, workflowDefinitionInput, ENTITY_TYPE_WORKFLOW_DEFINITION);

  // 3. Link it to the EntitySetting
  const { element } = await updateAttribute(executionContext, executionUser, entitySetting.id, 'EntitySetting', [
    { key: 'workflow_id', value: [workflowDefinition.id] },
  ]);
  return element;
};

/**
 * Delete workflow definition for an entity type.
 */
export const deleteWorkflowDefinition = async (
  context: AuthContext,
  user: AuthUser,
  entityType: string,
): Promise<any> => {
  const entitySetting = await getWorkflowConfig(context, user, entityType);
  if (entitySetting?.workflow_id) {
    const executionContext = bypassDraftContext(context);
    const { element } = await updateAttribute(executionContext, executionContext.user!, entitySetting.id, 'EntitySetting', [
      { key: 'workflow_id', value: [null] },
    ]);
    return element;
  }
  return entitySetting;
};

/**
 * Get workflow instance for an entity.
 */
export const getWorkflowInstance = async (
  context: AuthContext,
  user: AuthUser,
  entityId: string,
): Promise<any> => {
  const entity = await storeLoadById(context, user, entityId, 'Basic-Object');
  if (!entity) {
    return null;
  }

  const entitySetting = await getWorkflowConfig(context, user, entity.entity_type);
  const definitionData = await getDefinitionData(context, user, entitySetting);
  if (!definitionData) {
    return null;
  }

  const effectiveEntityId = entity.internal_id || entity.id;
  const instanceEntity = await findWorkflowInstanceEntity(context, user, effectiveEntityId);
  const currentState = instanceEntity?.currentState ?? definitionData.initialState;

  const allowedTransitions = await getAllowedTransitions(context, user, entityId);
  const id = instanceEntity?.internal_id ?? instanceEntity?.id ?? `initial-${effectiveEntityId}`;
  return {
    id,
    internal_id: id,
    __typename: 'WorkflowInstance',
    currentState: currentState || '',
    allowedTransitions,
  };
};

/**
 * Get allowed transitions for an entity.
 */
export const getAllowedTransitions = async (
  context: AuthContext,
  user: AuthUser,
  entityId: string,
): Promise<any[]> => {
  const entity = await storeLoadById(context, user, entityId, 'Basic-Object');
  if (!entity) {
    return [];
  }

  const entitySetting = await getWorkflowConfig(context, user, entity.entity_type);
  const definitionData = await getDefinitionData(context, user, entitySetting);

  if (!definitionData) {
    return [];
  }

  const effectiveEntityId = entity.internal_id || entity.id;
  const instanceEntity = await findWorkflowInstanceEntity(context, user, effectiveEntityId);
  const currentStateId = instanceEntity?.currentState ?? definitionData.initialState;

  const definition = WorkflowFactory.createDefinition(definitionData);
  const effectiveStateId = currentStateId || definition.getInitialState();
  if (!effectiveStateId || !definition.hasState(effectiveStateId)) {
    return [];
  }

  const transitions = definition.getTransitions(effectiveStateId);

  const resolvedTransitions = transitions.map((transition) => {
    return {
      event: transition.event,
      toState: transition.to,
      actions: transition.actionTypes || [],
    };
  });

  return resolvedTransitions;
};

/**
 * Get allowed next statuses for an entity.
 */
export const getAllowedNextStatuses = async (
  context: AuthContext,
  user: AuthUser,
  entityId: string,
): Promise<any[]> => {
  const transitions = await getAllowedTransitions(context, user, entityId);
  return transitions.map((transition) => transition.toStatus).filter((status) => status !== null && status !== undefined);
};

/**
 * Trigger a workflow event on an entity.
 * This is the main entry point for the backend logic.
 *
 * @param context The auth context
 * @param user The auth user
 * @param entityId The ID of the entity to trigger the event on
 * @param eventName The name of the event to trigger
 * @returns {Promise<TriggerResult>} The result of the trigger
 */
export const triggerWorkflowEvent = async (
  context: AuthContext,
  user: AuthUser,
  entityId: string,
  eventName: string,
): Promise<TriggerResult> => {
  // 1. Fetch the entity
  const entity = await storeLoadById(context, user, entityId, 'Basic-Object');
  if (!entity) {
    throw FunctionalError('Entity not found', { entityId });
  }

  // 2. Fetch its EntitySetting to get the workflow configuration
  const entitySetting = await getWorkflowConfig(context, user, entity.entity_type);
  const definitionData = await getDefinitionData(context, user, entitySetting);

  if (!definitionData) {
    return {
      success: false,
      reason: `Workflows are not configured for entity type: ${entity.entity_type}`,
    };
  }

  try {
    const executionContext = bypassDraftContext(context);
    const executionUser = executionContext.user!;

    const workflowContext = {
      entity,
      user: executionUser,
      context: executionContext,
    };

    const effectiveEntityId = entity.internal_id || entity.id;
    let instanceEntity = await findWorkflowInstanceEntity(executionContext, executionUser, effectiveEntityId);
    if (!instanceEntity) {
      instanceEntity = await initializeWorkflowInstance(executionContext, executionUser, entity, entitySetting, definitionData);
    }
    const currentStateId = instanceEntity.currentState;

    const definition = WorkflowFactory.createDefinition(definitionData);

    // 5. Create instance and Trigger the event
    const instance = WorkflowFactory.getInstance(definitionData, definition, currentStateId || '', workflowContext);
    const result = await instance.trigger(eventName);

    // 6. If successful, update the database
    if (result.success && instanceEntity) {
      const newState = instance.getCurrentState();

      // Update the instance entity
      const history = JSON.parse(instanceEntity.history || '[]');
      history.push({
        state: newState,
        user_id: user.id,
        timestamp: new Date().toISOString(),
        event: eventName,
      });
      const instanceId = instanceEntity.internal_id || instanceEntity.id;
      await updateAttribute(executionContext, executionUser, instanceId, ENTITY_TYPE_WORKFLOW_INSTANCE, [
        { key: 'currentState', value: [newState] },
        { key: 'history', value: [JSON.stringify(history)] },
      ]);

      const workflowInstance = await getWorkflowInstance(context, user, entityId);
      return { success: true, newState, instance: workflowInstance, entity };
    }

    return { ...result, entity };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Unknown error';
    return {
      success: false,
      reason: `Workflow execution failed: ${reason}`,
    };
  }
};

export const isStatusTemplateUsedInWorkflows = async (
  context: AuthContext,
  user: AuthUser,
  statusTemplateId: string,
): Promise<boolean> => {
  const executionContext = bypassDraftContext(context);
  const workflows = await fullEntitiesList<any>(executionContext, executionContext.user!, [ENTITY_TYPE_WORKFLOW_DEFINITION]);
  for (const workflow of workflows) {
    if (typeof workflow.workflow_content === 'string') {
      if (workflow.workflow_content.includes(statusTemplateId)) {
        return true;
      }
    } else if (workflow.workflow_content) {
      if (JSON.stringify(workflow.workflow_content).includes(statusTemplateId)) {
        return true;
      }
    }
  }
  return false;
};

/**
 * Save workflow definition as draft (autosave).
 * Does NOT validate - allows saving invalid workflows with errors.
 * Creates a new version instead of updating existing one.
 */
export const saveWorkflowDefinition = async (
  context: AuthContext,
  user: AuthUser,
  entityType: string,
  definition: string,
): Promise<any> => {
  const entitySetting = await getWorkflowConfig(context, user, entityType);
  if (!entitySetting) {
    throw FunctionalError('Entity setting not found for type', { entityType });
  }

  let definitionObj;
  try {
    definitionObj = JSON.parse(definition);
  } catch (_error) {
    throw FunctionalError('Invalid workflow definition JSON');
  }

  const executionContext = bypassDraftContext(context);
  const executionUser = executionContext.user!;

  // Validate and collect errors (don't throw)
  const validationResult = await validateWorkflowDefinitionData(
    executionContext,
    executionUser,
    definition,
    entityType,
    undefined,
    false, // Don't throw on errors
  );

  // Get all existing workflow definitions for this entity type
  const existingWorkflows = await fullEntitiesList<any>(executionContext, executionUser, [ENTITY_TYPE_WORKFLOW_DEFINITION]);
  const entityTypeWorkflows = existingWorkflows.filter(
    (w: any) => w.entity_type_target === entityType,
  );

  // Calculate next version number
  const maxVersion = entityTypeWorkflows.length > 0
    ? Math.max(...entityTypeWorkflows.map((w: any) => w.workflow_version || 0))
    : 0;
  const nextVersion = maxVersion + 1;

  const workflowName = definitionObj.name || `Workflow for ${entityType}`;

  // Create new draft version
  const workflowDefinitionInput = {
    name: workflowName,
    workflow_content: definition,
    workflow_published: false,
    workflow_version: nextVersion,
    entity_type_target: entityType,
    validation_errors: JSON.stringify(validationResult.errors),
  };

  const workflowDefinition = await createEntity(
    executionContext,
    executionUser,
    workflowDefinitionInput,
    ENTITY_TYPE_WORKFLOW_DEFINITION,
  );

  // Return the draft with validation status
  const workflowContent = typeof workflowDefinition.workflow_content === 'string'
    ? JSON.parse(workflowDefinition.workflow_content)
    : workflowDefinition.workflow_content;

  return {
    ...workflowContent,
    id: workflowDefinition.id,
    name: workflowDefinition.name,
    published: workflowDefinition.workflow_published,
    version: workflowDefinition.workflow_version,
    entity_type_target: workflowDefinition.entity_type_target,
    validation_errors: workflowDefinition.validation_errors,
  };
};

/**
 * Publish a workflow definition draft.
 * Only succeeds if the workflow passes validation.
 * Sets this version as published and unpublishes all other versions.
 */
export const publishWorkflowDefinition = async (
  context: AuthContext,
  user: AuthUser,
  workflowId: string,
): Promise<any> => {
  const executionContext = bypassDraftContext(context);
  const executionUser = executionContext.user!;

  // Load the workflow to publish
  const workflow = await storeLoadById<any>(executionContext, executionUser, workflowId, ENTITY_TYPE_WORKFLOW_DEFINITION);
  if (!workflow) {
    throw FunctionalError('Workflow definition not found', { workflowId });
  }

  const definition = typeof workflow.workflow_content === 'string'
    ? workflow.workflow_content
    : JSON.stringify(workflow.workflow_content);

  const entityType = workflow.entity_type_target;
  if (!entityType) {
    throw FunctionalError('Workflow entity_type_target not set');
  }

  // Validate the workflow (must be error-free to publish)
  const validationResult = await validateWorkflowDefinitionData(
    executionContext,
    executionUser,
    definition,
    entityType,
    workflowId,
    false,
  );

  if (!validationResult.isValid) {
    throw FunctionalError('Cannot publish workflow with validation errors', {
      errors: validationResult.errors,
    });
  }

  // Get entity setting
  const entitySetting = await getWorkflowConfig(context, user, entityType);
  if (!entitySetting) {
    throw FunctionalError('Entity setting not found for type', { entityType });
  }

  // Unpublish all other workflows for this entity type
  const existingWorkflows = await fullEntitiesList<any>(executionContext, executionUser, [ENTITY_TYPE_WORKFLOW_DEFINITION]);
  const entityTypeWorkflows = existingWorkflows.filter(
    (w: any) => w.entity_type_target === entityType && w.id !== workflowId,
  );

  for (const otherWorkflow of entityTypeWorkflows) {
    if (otherWorkflow.workflow_published) {
      await updateAttribute(executionContext, executionUser, otherWorkflow.id, ENTITY_TYPE_WORKFLOW_DEFINITION, [
        { key: 'workflow_published', value: [false] },
      ]);
    }
  }

  // Publish this workflow
  await updateAttribute(executionContext, executionUser, workflowId, ENTITY_TYPE_WORKFLOW_DEFINITION, [
    { key: 'workflow_published', value: [true] },
    { key: 'validation_errors', value: [JSON.stringify([])] }, // Clear errors on publish
  ]);

  // Update EntitySetting to point to this workflow
  await updateAttribute(executionContext, executionUser, entitySetting.id, 'EntitySetting', [
    { key: 'workflow_id', value: [workflowId] },
  ]);

  // Return the published workflow
  const publishedWorkflow = await storeLoadById<any>(executionContext, executionUser, workflowId, ENTITY_TYPE_WORKFLOW_DEFINITION);
  const workflowContent = typeof publishedWorkflow.workflow_content === 'string'
    ? JSON.parse(publishedWorkflow.workflow_content)
    : publishedWorkflow.workflow_content;

  return {
    ...workflowContent,
    id: publishedWorkflow.id,
    name: publishedWorkflow.name,
    published: publishedWorkflow.workflow_published,
    version: publishedWorkflow.workflow_version,
    entity_type_target: publishedWorkflow.entity_type_target,
    validation_errors: publishedWorkflow.validation_errors,
  };
};

/**
 * Get all workflow definition drafts for an entity type.
 * Returns all versions ordered by version DESC.
 */
export const getWorkflowDefinitionDrafts = async (
  context: AuthContext,
  user: AuthUser,
  entityType: string,
): Promise<any[]> => {
  const executionContext = bypassDraftContext(context);
  const executionUser = executionContext.user!;

  const allWorkflows = await fullEntitiesList<any>(executionContext, executionUser, [ENTITY_TYPE_WORKFLOW_DEFINITION]);
  const entityTypeWorkflows = allWorkflows
    .filter((w: any) => w.entity_type_target === entityType)
    .sort((a: any, b: any) => (b.workflow_version || 0) - (a.workflow_version || 0)); // DESC

  return entityTypeWorkflows.map((workflow: any) => {
    const workflowContent = typeof workflow.workflow_content === 'string'
      ? JSON.parse(workflow.workflow_content)
      : workflow.workflow_content;

    return {
      ...workflowContent,
      id: workflow.id,
      name: workflow.name,
      published: workflow.workflow_published,
      version: workflow.workflow_version,
      entity_type_target: workflow.entity_type_target,
      validation_errors: workflow.validation_errors,
    };
  });
};

/**
 * Get validation status for a workflow definition.
 */
export const getWorkflowDefinitionStatus = async (
  context: AuthContext,
  user: AuthUser,
  workflowId: string,
): Promise<any> => {
  const executionContext = bypassDraftContext(context);
  const executionUser = executionContext.user!;

  const workflow = await storeLoadById<any>(executionContext, executionUser, workflowId, ENTITY_TYPE_WORKFLOW_DEFINITION);
  if (!workflow) {
    throw FunctionalError('Workflow definition not found', { workflowId });
  }

  const validationErrors = workflow.validation_errors
    ? (typeof workflow.validation_errors === 'string' ? JSON.parse(workflow.validation_errors) : workflow.validation_errors)
    : [];

  return {
    published: workflow.workflow_published || false,
    version: workflow.workflow_version || 0,
    validationErrors,
    canPublish: validationErrors.length === 0,
  };
};
