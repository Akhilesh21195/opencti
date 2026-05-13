import React, { FunctionComponent, Suspense, useMemo } from 'react';
import { graphql, useLazyLoadQuery } from 'react-relay';
import Typography from '@mui/material/Typography';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Loader from '../../../components/Loader';
import { useFormatter } from '../../../components/i18n';
import LaunchIcon from '@mui/icons-material/Launch';
import IconButton from '@mui/material/IconButton';
import { Change } from '../../../components/common/table/ChangesTable';
import { DraftEntitySelection } from './DraftReviewEntityList';
import { DraftReviewDiffPanelContainerObjectsQuery } from './__generated__/DraftReviewDiffPanelContainerObjectsQuery.graphql';
import { DraftReviewDiffPanelSubTypeQuery } from './__generated__/DraftReviewDiffPanelSubTypeQuery.graphql';
import { DraftReviewDiffPanelResolveIdsQuery } from './__generated__/DraftReviewDiffPanelResolveIdsQuery.graphql';
import { DraftReviewDiffPanelEntityFieldsQuery } from './__generated__/DraftReviewDiffPanelEntityFieldsQuery.graphql';
import { DraftReviewDiffPanelEntityRelationsQuery } from './__generated__/DraftReviewDiffPanelEntityRelationsQuery.graphql';
import { DraftReviewDiffPanelEntityContainerRefsQuery } from './__generated__/DraftReviewDiffPanelEntityContainerRefsQuery.graphql';
import { resolveLink } from '../../../utils/Entity';
import { Link } from 'react-router-dom';
import { useComputeLink } from '../../../utils/hooks/useAppData';
import { containerTypes } from '../../../utils/hooks/useAttributes';

const draftReviewDiffPanelSubTypeQuery = graphql`
  query DraftReviewDiffPanelSubTypeQuery($entityType: String!) {
    subType(id: $entityType) {
      settings {
        attributesDefinitions {
          name
          label
        }
      }
    }
  }
`;

const draftReviewDiffPanelContainerObjectsQuery = graphql`
  query DraftReviewDiffPanelContainerObjectsQuery($draftId: String!, $containerId: String!) {
    draftWorkspaceContainerObjects(draftId: $draftId, containerId: $containerId) {
      entity_id
      entity_type
      representative_main
      draft_operation
    }
  }
`;

const draftReviewDiffPanelResolveIdsQuery = graphql`
  query DraftReviewDiffPanelResolveIdsQuery($draftId: String!, $ids: [String!]!) {
    draftWorkspaceResolveIds(draftId: $draftId, ids: $ids) {
      id
      representative_main
    }
  }
`;

const draftReviewDiffPanelEntityFieldsQuery = graphql`
  query DraftReviewDiffPanelEntityFieldsQuery($draftId: String!, $entityId: String!) {
    draftWorkspaceEntityFields(draftId: $draftId, entityId: $entityId) {
      field
      values
    }
  }
`;

const draftReviewDiffPanelEntityRelationsQuery = graphql`
  query DraftReviewDiffPanelEntityRelationsQuery($draftId: String!, $entityId: String!) {
    draftWorkspaceEntityRelations(draftId: $draftId, entityId: $entityId) {
      relation_id
      relationship_type
      from_id
      from_type
      from_name
      to_id
      to_type
      to_name
      draft_operation
    }
  }
`;

const draftReviewDiffPanelEntityContainerRefsQuery = graphql`
  query DraftReviewDiffPanelEntityContainerRefsQuery($draftId: String!, $entityId: String!) {
    draftWorkspaceEntityContainerRefs(draftId: $draftId, entityId: $entityId) {
      container_id
      container_type
      container_name
      draft_operation
    }
  }
`;

interface PatchValue {
  initial_value: string[];
  replaced_value: string[];
  added_value: string[];
  removed_value: string[];
}

type UpdatesPatch = Record<string, PatchValue>;

const EXCLUDED_PATCH_FIELDS = new Set(['standard_id', 'objects']);

const parseUpdatesPatch = (rawPatch: string | null | undefined): Change[] => {
  if (!rawPatch) return [];
  try {
    const patch: UpdatesPatch = JSON.parse(rawPatch);
    return Object.entries(patch)
      .filter(([field]) => !EXCLUDED_PATCH_FIELDS.has(field))
      .map(([field, values]) => {
        if (values.replaced_value && values.replaced_value.length > 0) {
          return {
            field,
            removed: values.initial_value?.map(String) ?? [],
            added: values.replaced_value.map(String),
          };
        }
        const initialList = values.initial_value?.map(String) ?? [];
        const addedItems = values.added_value?.map(String) ?? [];
        const removedItems = values.removed_value?.map(String) ?? [];
        const newList = [
          ...initialList.filter((v) => !removedItems.includes(v)),
          ...addedItems,
        ];
        return {
          field,
          removed: initialList,
          added: newList,
        };
      });
  } catch {
    return [];
  }
};

const buildFieldLabelMap = (
  attributesDefinitions: ReadonlyArray<{ name: string; label: string | null | undefined }> | null | undefined,
): Record<string, string> => {
  if (!attributesDefinitions) return {};
  return Object.fromEntries(
    attributesDefinitions
      .filter((a) => a.label)
      .map((a) => [a.name, a.label as string]),
  );
};

const formatFieldKey = (field: string | undefined, labelMap: Record<string, string>, t_i18n?: (key: string) => string): string => {
  if (!field) return '';
  if (t_i18n) {
    const translated = t_i18n(field);
    if (translated !== field) return translated;
  }
  if (labelMap[field]) return labelMap[field];
  const formatted = field.replace(/x_opencti_/g, '').replace(/_/g, ' ');
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
};

interface ContainerObjectsTabProps {
  draftId: string;
  containerId: string;
}

const ContainerObjectsTab: FunctionComponent<ContainerObjectsTabProps> = ({ draftId, containerId }) => {
  const { t_i18n } = useFormatter();
  const computeLink = useComputeLink();

  const data = useLazyLoadQuery<DraftReviewDiffPanelContainerObjectsQuery>(
    draftReviewDiffPanelContainerObjectsQuery,
    { draftId, containerId },
    { fetchPolicy: 'store-and-network' },
  );

  const objects = data.draftWorkspaceContainerObjects ?? [];

  if (objects.length === 0) {
    return (
      <Typography variant="body2" sx={{ color: 'text.secondary', mt: 2 }}>
        {t_i18n('No objects added or removed from this container')}
      </Typography>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', backgroundColor: 'background.paper', borderRadius: '4px', p: '16px' }}>
      <Box sx={{ display: 'flex', flexDirection: 'row', alignItems: 'center', mb: 2 }}>
        <Typography sx={{ width: 120, fontSize: 12, fontWeight: 600, color: 'text.secondary', fontFamily: 'IBM Plex Sans, sans-serif' }}>
          {t_i18n('Action')}
        </Typography>
        <Typography sx={{ flex: 1, fontSize: 12, fontWeight: 600, color: 'text.secondary', fontFamily: 'IBM Plex Sans, sans-serif' }}>
          {t_i18n('Type')}
        </Typography>
        <Typography sx={{ flex: 3, fontSize: 12, fontWeight: 600, color: 'text.secondary', fontFamily: 'IBM Plex Sans, sans-serif' }}>
          {t_i18n('Representation')}
        </Typography>
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {objects.map((obj) => {
          const isAdd = obj.draft_operation === 'add';
          const objectLink = computeLink({ id: obj.entity_id, entity_type: obj.entity_type });
          return (
            <Box
              key={obj.entity_id}
              sx={{ display: 'flex', flexDirection: 'row', alignItems: 'center' }}
            >
              <Box sx={{ width: 120 }}>
                <Chip
                  label={isAdd ? t_i18n('Added') : t_i18n('Removed')}
                  color={isAdd ? 'success' : 'error'}
                  size="small"
                  sx={{ borderRadius: '4px', height: 24, fontSize: 12, fontWeight: 600 }}
                />
              </Box>
              <Box sx={{ flex: 1, pr: 2 }}>
                <Typography sx={{ fontSize: 14, fontFamily: 'IBM Plex Sans, sans-serif', color: 'text.primary', wordBreak: 'break-word' }}>
                  {t_i18n(`entity_${obj.entity_type}`)}
                </Typography>
              </Box>
              <Box sx={{ flex: 3, display: 'flex', alignItems: 'center', justifyContent: 'space-between', minWidth: 0 }}>
                <Typography sx={{ fontSize: 14, fontFamily: 'IBM Plex Sans, sans-serif', color: 'text.primary', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', mr: 1 }}>
                  {obj.representative_main ?? obj.entity_id}
                </Typography>
                {objectLink && (
                  <IconButton
                    component={Link}
                    to={objectLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    size="small"
                    sx={{ width: 26, height: 26, borderRadius: '4px', color: 'primary.main', backgroundColor: 'action.hover', flexShrink: 0 }}
                  >
                    <LaunchIcon sx={{ fontSize: 18 }} />
                  </IconButton>
                )}
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
};

interface EntityRelationsTabProps {
  draftId: string;
  entityId: string;
}

const EntityRelationsTab: FunctionComponent<EntityRelationsTabProps> = ({ draftId, entityId }) => {
  const { t_i18n } = useFormatter();
  const computeLink = useComputeLink();

  const data = useLazyLoadQuery<DraftReviewDiffPanelEntityRelationsQuery>(
    draftReviewDiffPanelEntityRelationsQuery,
    { draftId, entityId },
    { fetchPolicy: 'store-and-network' },
  );

  const relations = data.draftWorkspaceEntityRelations ?? [];

  if (relations.length === 0) {
    return (
      <Typography variant="body2" sx={{ color: 'text.secondary', mt: 2 }}>
        {t_i18n('No relations created or deleted for this entity')}
      </Typography>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', backgroundColor: 'background.paper', borderRadius: '4px', p: '16px' }}>
      <Box sx={{ display: 'flex', flexDirection: 'row', alignItems: 'center', mb: 2 }}>
        <Typography sx={{ width: 120, fontSize: 12, fontWeight: 600, color: 'text.secondary', fontFamily: 'IBM Plex Sans, sans-serif' }}>
          {t_i18n('Action')}
        </Typography>
        <Typography sx={{ flex: 1, fontSize: 12, fontWeight: 600, color: 'text.secondary', fontFamily: 'IBM Plex Sans, sans-serif' }}>
          {t_i18n('Relation type')}
        </Typography>
        <Typography sx={{ flex: 3, fontSize: 12, fontWeight: 600, color: 'text.secondary', fontFamily: 'IBM Plex Sans, sans-serif' }}>
          {t_i18n('From → To')}
        </Typography>
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {relations.map((rel) => {
          const isCreate = rel.draft_operation === 'create';
          const relationLink = computeLink({
            id: rel.relation_id,
            entity_type: rel.relationship_type,
            relationship_type: rel.relationship_type,
            from: rel.from_id && rel.from_type ? { id: rel.from_id, entity_type: rel.from_type } : undefined,
            to: rel.to_id && rel.to_type ? { id: rel.to_id, entity_type: rel.to_type } : undefined,
          });
          return (
            <Box
              key={rel.relation_id}
              sx={{ display: 'flex', flexDirection: 'row', alignItems: 'center' }}
            >
              <Box sx={{ width: 120 }}>
                <Chip
                  label={isCreate ? t_i18n('Created') : t_i18n('Deleted')}
                  color={isCreate ? 'success' : 'error'}
                  size="small"
                  sx={{ borderRadius: '4px', height: 24, fontSize: 12, fontWeight: 600 }}
                />
              </Box>
              <Box sx={{ flex: 1, pr: 2 }}>
                <Typography sx={{ fontSize: 14, fontFamily: 'IBM Plex Sans, sans-serif', color: 'text.primary', wordBreak: 'break-word' }}>
                  {rel.relationship_type}
                </Typography>
              </Box>
              <Box sx={{ flex: 3, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography sx={{ fontSize: 14, fontFamily: 'IBM Plex Sans, sans-serif', color: 'text.primary', wordBreak: 'break-word' }}>
                  {rel.from_name || rel.from_id}
                  <Box component="span" sx={{ mx: 1, color: 'text.secondary' }}>→</Box>
                  {rel.to_name || rel.to_id}
                </Typography>
                {relationLink && (
                  <IconButton
                    component={Link}
                    to={relationLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    size="small"
                    sx={{ width: 26, height: 26, borderRadius: '4px', color: 'primary.main', backgroundColor: 'action.hover', flexShrink: 0 }}
                  >
                    <LaunchIcon sx={{ fontSize: 18 }} />
                  </IconButton>
                )}
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
};

interface EntityContainerRefsTabProps {
  draftId: string;
  entityId: string;
}

const EntityContainerRefsTab: FunctionComponent<EntityContainerRefsTabProps> = ({ draftId, entityId }) => {
  const { t_i18n } = useFormatter();

  const data = useLazyLoadQuery<DraftReviewDiffPanelEntityContainerRefsQuery>(
    draftReviewDiffPanelEntityContainerRefsQuery,
    { draftId, entityId },
    { fetchPolicy: 'store-and-network' },
  );

  const refs = data.draftWorkspaceEntityContainerRefs ?? [];

  if (refs.length === 0) {
    return (
      <Typography variant="body2" sx={{ color: 'text.secondary', mt: 2 }}>
        {t_i18n('No containers added or removed this entity')}
      </Typography>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', backgroundColor: 'background.paper', borderRadius: '4px', p: '16px' }}>
      <Box sx={{ display: 'flex', flexDirection: 'row', alignItems: 'center', mb: 2 }}>
        <Typography sx={{ width: 120, fontSize: 12, fontWeight: 600, color: 'text.secondary', fontFamily: 'IBM Plex Sans, sans-serif' }}>
          {t_i18n('Action')}
        </Typography>
        <Typography sx={{ flex: 1, fontSize: 12, fontWeight: 600, color: 'text.secondary', fontFamily: 'IBM Plex Sans, sans-serif' }}>
          {t_i18n('Type')}
        </Typography>
        <Typography sx={{ flex: 3, fontSize: 12, fontWeight: 600, color: 'text.secondary', fontFamily: 'IBM Plex Sans, sans-serif' }}>
          {t_i18n('Container')}
        </Typography>
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {refs.map((ref) => {
          const isAdd = ref.draft_operation === 'add';
          const containerBaseLink = resolveLink(ref.container_type);
          const containerLink = containerBaseLink ? `${containerBaseLink}/${ref.container_id}` : undefined;
          return (
            <Box
              key={ref.container_id}
              sx={{ display: 'flex', flexDirection: 'row', alignItems: 'center' }}
            >
              <Box sx={{ width: 120 }}>
                <Chip
                  label={isAdd ? t_i18n('Added to') : t_i18n('Removed from')}
                  color={isAdd ? 'success' : 'error'}
                  size="small"
                  sx={{ borderRadius: '4px', height: 24, fontSize: 12, fontWeight: 600 }}
                />
              </Box>
              <Box sx={{ flex: 1, pr: 2 }}>
                <Typography sx={{ fontSize: 14, fontFamily: 'IBM Plex Sans, sans-serif', color: 'text.primary', wordBreak: 'break-word' }}>
                  {t_i18n(`entity_${ref.container_type}`)}
                </Typography>
              </Box>
              <Box sx={{ flex: 3, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography sx={{ fontSize: 14, fontFamily: 'IBM Plex Sans, sans-serif', color: 'text.primary', wordBreak: 'break-word' }}>
                  {ref.container_name || ref.container_id}
                </Typography>
                {containerLink && (
                  <IconButton
                    component={Link}
                    to={containerLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    size="small"
                    sx={{ width: 26, height: 26, borderRadius: '4px', color: 'primary.main', backgroundColor: 'action.hover', flexShrink: 0 }}
                  >
                    <LaunchIcon sx={{ fontSize: 18 }} />
                  </IconButton>
                )}
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
};

const STIX_ID_REGEX = /^[a-z][a-z0-9-]+--[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isResolvableId = (value: string): boolean => STIX_ID_REGEX.test(value) || UUID_REGEX.test(value);

interface DraftReviewResolvedChangesProps {
  draftId: string;
  changes: Change[];
  labelMap: Record<string, string>;
  renderChangeValues: (values?: readonly string[] | null, isRemoved?: boolean, idLabelMap?: Record<string, string>) => React.ReactNode;
}

const DraftReviewResolvedChanges: FunctionComponent<DraftReviewResolvedChangesProps> = ({
  draftId,
  changes,
  labelMap,
  renderChangeValues,
}) => {
  const { t_i18n } = useFormatter();
  const stixIds = useMemo(() => {
    return Array.from(new Set(
      changes.flatMap((c) => [...(c.added ?? []), ...(c.removed ?? [])]).filter(isResolvableId),
    ));
  }, [changes]);

  const resolvedData = useLazyLoadQuery<DraftReviewDiffPanelResolveIdsQuery>(
    draftReviewDiffPanelResolveIdsQuery,
    { draftId, ids: stixIds },
    { fetchPolicy: 'store-and-network' },
  );

  const idLabelMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const item of resolvedData.draftWorkspaceResolveIds ?? []) {
      if (item.representative_main) map[item.id] = item.representative_main;
    }
    return map;
  }, [resolvedData]);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {changes.map((row) => (
        <Box key={row.field} sx={{ backgroundColor: 'background.paper', borderRadius: '4px', p: '8px 16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <Typography sx={{ color: 'text.secondary', fontWeight: 500, fontSize: 12, fontFamily: 'IBM Plex Sans, sans-serif', letterSpacing: '0.0075em' }}>
            {formatFieldKey(row.field, labelMap, t_i18n)}
          </Typography>
          <Box sx={{ display: 'flex', flexDirection: 'row', gap: '16px' }}>
            <Box sx={{ flex: 1, fontSize: 14, fontFamily: 'IBM Plex Sans, sans-serif', letterSpacing: '0.0075em' }}>
              {renderChangeValues(row.removed, true, idLabelMap)}
            </Box>
            <Box sx={{ flex: 1, fontSize: 14, fontFamily: 'IBM Plex Sans, sans-serif', letterSpacing: '0.0075em' }}>
              {renderChangeValues(row.added, false, idLabelMap)}
            </Box>
          </Box>
        </Box>
      ))}
    </Box>
  );
};

interface DraftReviewEntityFieldsProps {
  draftId: string;
  entityId: string;
  mode: 'create' | 'delete';
  labelMap: Record<string, string>;
  renderChangeValues: (values?: readonly string[] | null, isRemoved?: boolean, idLabelMap?: Record<string, string>) => React.ReactNode;
}

const DraftReviewEntityFields: FunctionComponent<DraftReviewEntityFieldsProps> = ({
  draftId,
  entityId,
  mode,
  labelMap,
  renderChangeValues,
}) => {
  const fieldsData = useLazyLoadQuery<DraftReviewDiffPanelEntityFieldsQuery>(
    draftReviewDiffPanelEntityFieldsQuery,
    { draftId, entityId },
    { fetchPolicy: 'store-and-network' },
  );

  const rawFields: ReadonlyArray<{ field: string; values: ReadonlyArray<string> }> = fieldsData.draftWorkspaceEntityFields ?? [];
  const changes: Change[] = rawFields.filter(({ field }) => !EXCLUDED_PATCH_FIELDS.has(field)).map(({ field, values }) => ({
    field,
    removed: mode === 'delete' ? [...values] : [],
    added: mode === 'create' ? [...values] : [],
  }));

  if (changes.length === 0) {
    return null;
  }

  return (
    <DraftReviewResolvedChanges
      draftId={draftId}
      changes={changes}
      labelMap={labelMap}
      renderChangeValues={renderChangeValues}
    />
  );
};

interface DraftReviewDiffPanelContentProps {
  draftId: string;
  entity: DraftEntitySelection;
}

const DraftReviewDiffPanelContent: FunctionComponent<DraftReviewDiffPanelContentProps> = ({
  draftId,
  entity,
}) => {
  const { t_i18n } = useFormatter();
  const entityId = entity.id;

  const subTypeData = useLazyLoadQuery<DraftReviewDiffPanelSubTypeQuery>(
    draftReviewDiffPanelSubTypeQuery,
    { entityType: entity.entity_type },
    { fetchPolicy: 'store-and-network' },
  );

  const labelMap = buildFieldLabelMap(subTypeData.subType?.settings?.attributesDefinitions);

  const renderHeader = () => {
    const link = resolveLink(entity.entity_type);
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', mb: 3, gap: 1 }}>
        <Typography sx={{ fontFamily: 'Geologica, sans-serif', fontSize: 14, fontWeight: 600, color: 'text.primary', letterSpacing: '0.0075em' }}>
          {entity.representative_main}
        </Typography>
        {link && (
          <IconButton
            component={Link}
            to={`${link}/${entity.id}`}
            target="_blank"
            rel="noopener noreferrer"
            size="small"
            sx={{
              width: 26,
              height: 26,
              borderRadius: '4px',
              color: 'primary.main',
              backgroundColor: 'action.hover',
            }}
          >
            <LaunchIcon sx={{ fontSize: 18 }} />
          </IconButton>
        )}
      </Box>
    );
  };

  const renderColumnsHeader = () => (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <Typography variant="h3" sx={{ fontWeight: 800 }}>
        {t_i18n('Attributes')}
      </Typography>
      <Box sx={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '7px', width: '100%', mb: '8px' }}>
        <Box sx={{ flex: 1, backgroundColor: 'background.default', borderLeft: '1px solid', borderLeftColor: 'error.main', borderRadius: '4px', py: '6px', display: 'flex', justifyContent: 'center' }}>
          <Typography sx={{ color: 'error.main', fontSize: 10, fontFamily: 'IBM Plex Sans, sans-serif', letterSpacing: '0.0075em' }}>
            {t_i18n('Original Value')}
          </Typography>
        </Box>
        <Box sx={{ flex: 1, backgroundColor: 'background.default', borderLeft: '2px solid', borderLeftColor: 'success.main', borderRadius: '4px', py: '6px', display: 'flex', justifyContent: 'center' }}>
          <Typography sx={{ color: 'success.main', fontSize: 10, fontFamily: 'IBM Plex Sans, sans-serif', letterSpacing: '0.0075em' }}>
            {t_i18n('New value')}
          </Typography>
        </Box>
      </Box>
    </Box>
  );

  const renderChangeValues = (values?: readonly string[] | null, isRemoved = false, idLabelMap: Record<string, string> = {}) => {
    if (!values || values.length === 0) {
      return (
        <Typography sx={{ color: isRemoved ? 'text.secondary' : 'text.primary', fontSize: 14, fontFamily: 'IBM Plex Sans, sans-serif', letterSpacing: '0.0075em' }}>
          -
        </Typography>
      );
    }
    return values.map((s, i) => {
      const displayValue = idLabelMap[s] ?? s;
      return (
        <Box key={`${s}-${i}`} sx={{ mb: i < values.length - 1 ? 1 : 0, color: isRemoved ? 'text.secondary' : 'text.primary' }}>
          <Typography sx={{ fontSize: 14, fontFamily: 'IBM Plex Sans, sans-serif', color: isRemoved ? 'text.secondary' : 'text.primary', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {displayValue}
          </Typography>
        </Box>
      );
    });
  };

  const operation = entity.draft_operation;
  const isContainer = containerTypes.includes(entity.entity_type);

  if (operation === 'create' || operation === 'delete' || operation === 'delete_linked') {
    const mode = operation === 'create' ? 'create' : 'delete';
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
        {renderHeader()}
        {renderColumnsHeader()}
        <Suspense fallback={<Loader />}>
          <DraftReviewEntityFields
            draftId={draftId}
            entityId={entityId}
            mode={mode}
            labelMap={labelMap}
            renderChangeValues={renderChangeValues}
          />
        </Suspense>
        {isContainer && (
          <Suspense fallback={<Loader />}>
            <Typography variant="h3" sx={{ fontWeight: 800 }}>
              {t_i18n('Entities, observables & relations contained into container')}
            </Typography>
            <ContainerObjectsTab draftId={draftId} containerId={entityId} />
          </Suspense>
        )}
        <Suspense fallback={<Loader />}>
          <Typography variant="h3" sx={{ fontWeight: 800 }}>
            {t_i18n('Relations')}
          </Typography>
          <EntityRelationsTab draftId={draftId} entityId={entityId} />
        </Suspense>
      </Box>
    );
  }

  const changes = parseUpdatesPatch(entity.draft_updates_patch);

  const renderFieldsTab = () => (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {renderColumnsHeader()}

      {changes.length === 0 ? (
        <Typography variant="body2" sx={{ color: 'text.secondary', mt: 2 }}>
          {t_i18n('No field changes detected for this entity')}
        </Typography>
      ) : (
        <Suspense fallback={<Loader />}>
          <DraftReviewResolvedChanges
            draftId={draftId}
            changes={changes}
            labelMap={labelMap}
            renderChangeValues={renderChangeValues}
          />
        </Suspense>
      )}
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {renderHeader()}

      {operation !== 'update_linked' && renderFieldsTab()}

      {isContainer && (
        <Suspense fallback={<Loader />}>
          <Typography variant="h3" sx={{ fontWeight: 800 }}>
            {t_i18n('Entities, observables & relations contained into container')}
          </Typography>
          <ContainerObjectsTab draftId={draftId} containerId={entityId} />
        </Suspense>
      )}
      <Suspense fallback={<Loader />}>
        <Typography variant="h3" sx={{ fontWeight: 800 }}>
          {t_i18n('Relations')}
        </Typography>
        <EntityRelationsTab draftId={draftId} entityId={entityId} />
      </Suspense>
      <Suspense fallback={<Loader />}>
        <Typography variant="h3" sx={{ fontWeight: 800 }}>
          {t_i18n('Containers')}
        </Typography>
        <EntityContainerRefsTab draftId={draftId} entityId={entityId} />
      </Suspense>
    </Box>
  );
};

interface DraftReviewDiffPanelProps {
  draftId: string;
  entity: DraftEntitySelection | null;
}

const DraftReviewDiffPanel: FunctionComponent<DraftReviewDiffPanelProps> = ({
  draftId,
  entity,
}) => {
  const { t_i18n } = useFormatter();

  if (!entity) {
    return (
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          color: 'text.secondary',
        }}
      >
        <Typography variant="body2">
          {t_i18n('Select an entity on the left to see its changes')}
        </Typography>
      </Box>
    );
  }

  return (
    <Suspense fallback={<Loader />}>
      <DraftReviewDiffPanelContent draftId={draftId} entity={entity} />
    </Suspense>
  );
};

export default DraftReviewDiffPanel;
