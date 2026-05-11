import { ReactNode } from 'react';
import { Tooltip, Box, Typography, Divider } from '@mui/material';
import { useFormatter } from '../../../../../components/i18n';

interface ValidationError {
  type: string;
  message: string;
  path?: string;
}

interface ValidationErrorsTooltipProps {
  errors: ValidationError[];
  children: ReactNode;
}

const ValidationErrorsTooltip = ({ errors, children }: ValidationErrorsTooltipProps) => {
  const { t_i18n } = useFormatter();

  if (errors.length === 0) {
    return <>{children}</>;
  }

  // Group errors by type
  const groupedErrors = errors.reduce((acc, error) => {
    if (!acc[error.type]) {
      acc[error.type] = [];
    }
    acc[error.type].push(error);
    return acc;
  }, {} as Record<string, ValidationError[]>);

  const tooltipContent = (
    <Box sx={{ maxWidth: 400, p: 1 }}>
      <Typography variant="subtitle2" sx={{ fontWeight: 'bold', mb: 1 }}>
        {t_i18n('Validation Errors')} ({errors.length})
      </Typography>
      <Divider sx={{ mb: 1 }} />
      {Object.entries(groupedErrors).map(([type, typeErrors]) => (
        <Box key={type} sx={{ mb: 1.5 }}>
          <Typography variant="caption" sx={{ fontWeight: 'bold', color: 'error.main', textTransform: 'capitalize' }}>
            {type.replace(/_/g, ' ')}
          </Typography>
          {typeErrors.map((error, index) => (
            <Box key={index} sx={{ ml: 1, mt: 0.5 }}>
              <Typography variant="caption" component="div">
                • {error.message}
              </Typography>
              {error.path && (
                <Typography variant="caption" component="div" sx={{ ml: 1.5, color: 'text.secondary', fontStyle: 'italic' }}>
                  {error.path}
                </Typography>
              )}
            </Box>
          ))}
        </Box>
      ))}
    </Box>
  );

  return (
    <Tooltip title={tooltipContent} placement="bottom-start">
      {children}
    </Tooltip>
  );
};

export default ValidationErrorsTooltip;
