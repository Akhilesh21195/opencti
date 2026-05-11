# Workflow Versioning & Publishing Implementation Plan

## Overview
Transform the workflow system from single-version with manual save to a multi-version system with autosave and publish workflow.

## Current State
- **Storage**: Single workflow definition per entity type
- **Saving**: Manual save button
- **Validation**: Throws errors immediately, blocking save
- **Status**: No concept of published vs draft

## Target State
- **Storage**: Multiple workflow definitions (versions) per entity type
- **Saving**: Autosave on changes
- **Validation**: Aggregate errors, allow saving invalid workflows
- **Publishing**: Three states:
  - 🟢 Green: Saved and published (active)
  - 🟠 Orange: Saved but not published (newer draft exists)
  - 🔴 Red: Saved but cannot publish (validation errors, show tooltip)

---

## Phase 1: Backend Schema Changes

### 1.1 Update Workflow Definition Entity
**File**: `opencti-graphql/src/modules/workflow/storage/workflow-definition-entity.ts`

Add new attributes:
```typescript
{ name: 'published', label: 'Published', type: 'boolean', mandatoryType: 'no', editDefault: false, multiple: false, upsert: false, isFilterable: true },
{ name: 'version', label: 'Version', type: 'numeric', precision: 'integer', mandatoryType: 'no', editDefault: false, multiple: false, upsert: false, isFilterable: true },
{ name: 'entity_type_target', label: 'Entity type target', type: 'string', format: 'short', mandatoryType: 'external', editDefault: true, multiple: false, upsert: true, isFilterable: true },
{ name: 'validation_errors', label: 'Validation errors', type: 'string', format: 'json', mandatoryType: 'no', editDefault: false, multiple: false, upsert: false, isFilterable: false },
{ name: 'created_by_user_id', label: 'Created by user', type: 'string', format: 'id', mandatoryType: 'no', editDefault: false, multiple: false, upsert: false, isFilterable: true },
```

### 1.2 Update Validation Logic
**File**: `opencti-graphql/src/modules/workflow/workflow-validation.ts`

Transform `validateWorkflowDefinitionData` to return errors instead of throwing:
- Change return type from `void` to `{ isValid: boolean; errors: ValidationError[] }`
- Replace all `throw ValidationError(...)` with `errors.push({ type: 'error_type', message: '...' })`
- Continue validation even after errors
- Return aggregated errors at the end

### 1.3 GraphQL Schema Updates
**File**: `opencti-graphql/src/modules/workflow/api/workflow.graphql`

Add new types:
```graphql
type WorkflowValidationError {
  type: String!
  message: String!
  path: String
}

type WorkflowDefinitionStatus {
  published: Boolean!
  version: Int!
  validationErrors: [WorkflowValidationError!]!
  canPublish: Boolean!
}

extend type WorkflowDefinition {
  published: Boolean
  version: Int
  entity_type_target: String
  validation_errors: String
  validationStatus: WorkflowDefinitionStatus
}
```

Add new mutations:
```graphql
extend type Mutation {
  workflowDefinitionSave(entityType: String!, definition: String!): WorkflowDefinition
  workflowDefinitionPublish(id: ID!): WorkflowDefinition
  workflowDefinitionGet Drafts(entityType: String!): [WorkflowDefinition!]!
}
```

---

## Phase 2: Backend Domain Logic

### 2.1 Autosave Mutation
**File**: `opencti-graphql/src/modules/workflow/domain/workflow-domain.ts`

Create `saveWorkflowDefinition`:
- Always create a new version (increment version number)
- Don't set `published = true`
- Run validation and store errors in `validation_errors` field
- Don't throw on validation failure
- Return the saved draft with validation status

### 2.2 Publish Mutation  
**File**: `opencti-graphql/src/modules/workflow/domain/workflow-domain.ts`

Create `publishWorkflowDefinition`:
- Validate workflow (must be error-free)
- If valid:
  - Set current draft `published = true`
  - Set all other versions for this entity type `published = false`
  - Update EntitySetting.workflow_id to point to this version
- If invalid:
  - Return error with validation details
  - Don't modify any records

### 2.3 Get Drafts Query
**File**: `opencti-graphql/src/modules/workflow/domain/workflow-domain.ts`

Create `getWorkflowDrafts`:
- Return all workflow definitions for an entity type
- Order by version DESC
- Include validation status for each

### 2.4 Update Resolvers
**File**: `opencti-graphql/src/modules/workflow/api/workflow-resolvers.ts`

Add resolvers for:
- `workflowDefinitionSave`
- `workflowDefinitionPublish`
- `workflowDefinitionGetDrafts`
- `WorkflowDefinitionStatus` computed field

---

## Phase 3: Frontend Changes

### 3.1 Update GraphQL Queries/Mutations
**File**: `opencti-front/src/private/components/settings/sub_types/workflow/Workflow.tsx`

Add new fragments and mutations:
```graphql
fragment WorkflowValidationStatus on WorkflowDefinition {
  id
  version
  published
  validationStatus {
    published
    version
    validationErrors {
      type
      message
      path
    }
    canPublish
  }
}

mutation WorkflowDefinitionSaveMutation($entityType: String!, $definition: String!) {
  workflowDefinitionSave(entityType: $entityType, definition: $definition) {
    id
    ...WorkflowValidationStatus
  }
}

mutation WorkflowDefinitionPublishMutation($id: ID!) {
  workflowDefinitionPublish(id: $id) {
    id
    ...WorkflowValidationStatus
  }
}
```

### 3.2 Implement Autosave
**File**: `opencti-front/src/private/components/settings/sub_types/workflow/Workflow.tsx`

Changes:
- Remove save button
- Add `useEffect` with debounce (500ms) to watch for node/edge changes
- Call `workflowDefinitionSave` mutation on changes
- Show saving indicator during save operation
- Handle save errors gracefully

### 3.3 Create Publish Button Component
**File**: `opencti-front/src/private/components/settings/sub_types/workflow/PublishButton.tsx`

New component with three states:
```tsx
interface PublishButtonProps {
  workflowId: string;
  validationStatus: WorkflowValidationStatus;
  onPublish: () => void;
}

// Green (published && no new changes)
// Orange (not published && can publish)
// Red (not published && cannot publish due to errors)
```

Visual design:
- Button with icon (CheckCircle / Warning / Error)
- Color based on state
- Tooltip showing validation errors when red
- Disabled when green (already published)
- Click triggers publish mutation when orange

### 3.4 Error Tooltip Component
**File**: `opencti-front/src/private/components/settings/sub_types/workflow/ValidationErrorsTooltip.tsx`

Display validation errors in structured format:
- Group by error type
- Show error message and path
- Clickable to highlight problematic node/edge (future enhancement)

### 3.5 Update Workflow Component Layout
**File**: `opencti-front/src/private/components/settings/sub_types/workflow/Workflow.tsx`

New Panel layout:
```tsx
<Panel position="top-right">
  {isSaving && <CircularProgress size={20} />}
  <PublishButton 
    workflowId={currentDraftId}
    validationStatus={validationStatus}
    onPublish={handlePublish}
  />
  <Button onClick={handleAddStatus}>Add Status</Button>
</Panel>
```

---

## Phase 4: Migration & Testing

### 4.1 Data Migration
Create migration script to:
- Add `published = true` to all existing workflow definitions
- Add `version = 1` to all existing workflows
- Add `entity_type_target` based on EntitySetting relationship

### 4.2 Testing Strategy
- Unit tests for validation aggregation
- Integration tests for save/publish flow
- E2E tests for autosave behavior
- E2E tests for publish button states

---

## Implementation Order

1. ✅ Update backend schema (workflow-definition-entity.ts)
2. ✅ Modify validation to aggregate errors (workflow-validation.ts)
3. ✅ Add GraphQL schema types and mutations (workflow.graphql)
4. ✅ Implement save/publish domain logic (workflow-domain.ts)
5. ✅ Add resolvers (workflow-resolvers.ts)
6. ✅ Update frontend queries/mutations
7. ✅ Implement autosave
8. ✅ Create publish button component
9. ✅ Create error tooltip component
10. ✅ Update UI layout
11. ✅ Write tests
12. ✅ Create migration script

---

## Risk Assessment

### High Risk
- Data migration: Existing workflows must not break
- Validation changes: Must not affect running workflows

### Medium Risk
- Autosave performance: Too frequent saves could overload backend
- Version management: Need to prevent version explosion

### Mitigation
- Add debounce to autosave (500ms minimum)
- Add periodic cleanup of old unpublished versions (keep last 10)
- Extensive testing before migration
- Feature flag for gradual rollout

---

## Future Enhancements
- Workflow version comparison/diff view
- Rollback to previous published version
- Workflow approval workflow (request to publish)
- Scheduled publishing
- Clickable validation errors that highlight problem area
