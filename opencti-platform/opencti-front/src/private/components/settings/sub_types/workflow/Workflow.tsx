import { useCallback, useEffect, useState, useRef } from 'react';
import ReactFlow, { Edge, EdgeMouseHandler, Node, NodeMouseHandler, Panel, useEdgesState, useNodesState, useReactFlow } from 'reactflow';
import 'reactflow/dist/style.css';
import WorkflowEditionDrawer from './WorkflowEditionDrawer';
import useWorkflowLayout, { LayoutOptions, Direction } from './hooks/useWorkflowLayout';
import nodeTypes from './NodeTypes';
import edgeTypes from './EdgeTypes';
import Button from '@common/button/Button';
import { Typography, CircularProgress } from '@mui/material';
import { NEW_STATUS_NAME, transformToWorkflowDefinition, WorkflowNodeType } from './utils';
import { graphql, PreloadedQuery, usePreloadedQuery } from 'react-relay';
import { workflowQuery } from '../SubTypeWorkflow';
import { SubTypeWorkflowQuery } from '../__generated__/SubTypeWorkflowQuery.graphql';
import useApiMutation from '../../../../../utils/hooks/useApiMutation';
import { useFormatter } from '../../../../../components/i18n';
import { WorkflowDefinitionMutation } from './__generated__/WorkflowDefinitionMutation.graphql';
import { WorkflowDefinitionSaveMutation } from './__generated__/WorkflowDefinitionSaveMutation.graphql';
import { WorkflowDefinitionPublishMutation } from './__generated__/WorkflowDefinitionPublishMutation.graphql';
import { useWorkflowInitialElements } from './hooks/useWorkflowInitialElements';
import { usePlaceholdersSync } from './hooks/usePlaceholdersSync';
import { useStatusConnection } from './hooks/useStatusConnection';
import { useTheme } from '@mui/material/styles';
import type { Theme } from '../../../../../components/Theme';
import PublishButton from './PublishButton';

const workflowDefinitionSetMutation = graphql`
  mutation WorkflowDefinitionMutation($entityType: String!, $definition: String!) {
    workflowDefinitionSet(entityType: $entityType, definition: $definition) {
      id
    }
  }
`;

const workflowDefinitionSaveMutation = graphql`
  mutation WorkflowDefinitionSaveMutation($entityType: String!, $definition: String!) {
    workflowDefinitionSave(entityType: $entityType, definition: $definition) {
      id
      name
      published
      version
      entity_type_target
      validation_errors
    }
  }
`;

const workflowDefinitionPublishMutation = graphql`
  mutation WorkflowDefinitionPublishMutation($id: ID!) {
    workflowDefinitionPublish(id: $id) {
      id
      name
      published
      version
      entity_type_target
      validation_errors
    }
  }
`;

const workflowDefinitionStatusQuery = graphql`
  query WorkflowDefinitionStatusQuery($id: ID!) {
    workflowDefinitionStatus(id: $id) {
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
`;

const defaultViewport = { x: 0, y: 0, zoom: 1.5 };
const proOptions = { account: 'paid-pro', hideAttribution: true };
const fitViewOptions = {};

const emptyElement = {
  id: NEW_STATUS_NAME,
  type: WorkflowNodeType.placeholder,
  data: {},
  position: { x: 0, y: 0 },
};

const Workflow = ({ queryRef }: { queryRef: PreloadedQuery<SubTypeWorkflowQuery> }) => {
  const { t_i18n } = useFormatter();
  const theme = useTheme<Theme>();
  const { fitView, getNode } = useReactFlow();

  const { workflowDefinition, statusTemplates, members } = usePreloadedQuery<SubTypeWorkflowQuery>(
    workflowQuery,
    queryRef,
  );

  // 1. Get initial edges and nodes from workflow definition
  const { initialNodes, initialEdges } = useWorkflowInitialElements(workflowDefinition, statusTemplates, members);

  const [nodes, _dispatchNodes, onNodesChange] = useNodesState<Node>(initialNodes);
  const [edges, _dispatchEdges, onEdgesChange] = useEdgesState<Edge>(initialEdges);
  // 2. Sync Placeholders (The effect is now tucked away)
  usePlaceholdersSync(nodes, edges);

  const layoutOptions: LayoutOptions = {
    direction: 'TB' as Direction,
    spacing: [50, 50],
  };

  // 3. Sync layout and recenter graph
  useWorkflowLayout(layoutOptions);

  useEffect(() => {
    fitView();
  }, [nodes, edges, fitView]);

  // Autosave state
  const [currentWorkflowId, setCurrentWorkflowId] = useState<string | null>(workflowDefinition?.id || null);
  const [isSaving, setIsSaving] = useState(false);
  const [validationStatus, setValidationStatus] = useState<any>(null);
  const autosaveTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Autosave mutation (creates new versions)
  const [saveWorkflowDefinitionMutation] = useApiMutation<WorkflowDefinitionSaveMutation>(
    workflowDefinitionSaveMutation,
  );

  // Publish mutation
  const [publishWorkflowDefinitionMutation] = useApiMutation<WorkflowDefinitionPublishMutation>(
    workflowDefinitionPublishMutation,
    undefined,
    { successMessage: t_i18n('Workflow published successfully') },
  );

  // Legacy save mutation (kept for compatibility)
  const [saveWorkflowDefinition] = useApiMutation<WorkflowDefinitionMutation>(
    workflowDefinitionSetMutation,
    undefined,
    { successMessage: t_i18n('Workflow successfully updated') },
  );

  // Autosave effect with debounce (500ms)
  useEffect(() => {
    // Clear existing timer
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
    }

    // Don't autosave if no nodes (empty workflow)
    if (nodes.length === 0) {
      return;
    }

    // Set new timer for autosave
    autosaveTimerRef.current = setTimeout(() => {
      const finalSchema = transformToWorkflowDefinition(nodes, edges, workflowDefinition);
      setIsSaving(true);

      saveWorkflowDefinitionMutation({
        variables: {
          entityType: 'DraftWorkspace',
          definition: JSON.stringify(finalSchema),
        },
        onCompleted: (data: any) => {
          setIsSaving(false);
          if (data?.workflowDefinitionSave) {
            setCurrentWorkflowId(data.workflowDefinitionSave.id);
            // Parse validation errors
            const errors = data.workflowDefinitionSave.validation_errors
              ? JSON.parse(data.workflowDefinitionSave.validation_errors)
              : [];
            setValidationStatus({
              published: data.workflowDefinitionSave.published,
              version: data.workflowDefinitionSave.version,
              validationErrors: errors,
              canPublish: errors.length === 0,
            });
          }
        },
        onError: () => {
          setIsSaving(false);
        },
      });
    }, 500); // 500ms debounce

    // Cleanup on unmount
    return () => {
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
      }
    };
  }, [nodes, edges]); // Re-run when nodes or edges change

  const handlePublish = () => {
    if (currentWorkflowId && validationStatus?.canPublish) {
      publishWorkflowDefinitionMutation({
        variables: { id: currentWorkflowId },
        onCompleted: (data: any) => {
          if (data?.workflowDefinitionPublish) {
            const errors = data.workflowDefinitionPublish.validation_errors
              ? JSON.parse(data.workflowDefinitionPublish.validation_errors)
              : [];
            setValidationStatus({
              published: data.workflowDefinitionPublish.published,
              version: data.workflowDefinitionPublish.version,
              validationErrors: errors,
              canPublish: errors.length === 0,
            });
          }
        },
      });
    }
  };

  // Edit status and trantions
  const [open, setOpen] = useState<boolean>(false);
  const [selectedElement, setSelectedElement] = useState<Node | Edge>(emptyElement);
  const onNodeClick: NodeMouseHandler = useCallback(
    (_, node) => {
      getNode(node.id);
      // On placeholder click we need to give the parent status
      if (node.type === WorkflowNodeType.placeholder) {
        setSelectedElement({ ...node, source: node.id.replace('placeholder-', '') });
      } else {
        setSelectedElement(node);
      }
      setOpen(true);
    },
    [getNode],
  );

  const onEdgeClick: EdgeMouseHandler = useCallback(
    (_event, edge) => {
      const newState = {
        id: edge.id,
        type: WorkflowNodeType.placeholder,
        data: { name: null, conditions: {} },
        position: { x: 0, y: 0 },
        source: edge.source,
        target: edge.target,
      };
      setSelectedElement(newState);
      setOpen(true);
    },
    [],
  );

  const onConnect = useStatusConnection();

  return (
    <div style={{ width: '100%', height: '100%', margin: 0, overflow: 'hidden' }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onConnect={onConnect}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodeClick={onNodeClick}
        onEdgeClick={onEdgeClick}
        fitView
        defaultViewport={defaultViewport}
        minZoom={0.2}
        fitViewOptions={fitViewOptions}
        nodesDraggable={false}
        zoomOnDoubleClick={false}
        proOptions={proOptions}
      >
        {nodes.length ? (
          <Panel position="top-right" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {isSaving && (
              <CircularProgress size={20} sx={{ alignSelf: 'center' }} />
            )}
            <PublishButton
              validationStatus={validationStatus}
              onPublish={handlePublish}
              disabled={isSaving}
            />
            <Button
              onClick={() => {
                setSelectedElement({
                  id: NEW_STATUS_NAME,
                  type: WorkflowNodeType.placeholder,
                  data: {},
                  position: { x: 0, y: 0 },
                });
                setOpen(true);
              }}
            >
              {t_i18n('Add Status')}
            </Button>
          </Panel>
        ) : (
          <Panel
            position="top-center"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 12,
              top: '40%',
            }}
          >
            <Typography variant="subtitle2" color={theme.palette.text.light}>
              {t_i18n('Start to define your workflow by adding a Status.')}
            </Typography>
            <Button
              onClick={() => {
                setSelectedElement({
                  id: NEW_STATUS_NAME,
                  type: WorkflowNodeType.placeholder,
                  data: {},
                  position: { x: 0, y: 0 },
                });
                setOpen(true);
              }}
            >
              {t_i18n('Add Status')}
            </Button>
          </Panel>
        )}
      </ReactFlow>
      <WorkflowEditionDrawer
        open={open}
        selectedElement={selectedElement}
        onClose={() => {
          setSelectedElement(emptyElement);
          setOpen(false);
        }}
      />
    </div>
  );
};
export default Workflow;
