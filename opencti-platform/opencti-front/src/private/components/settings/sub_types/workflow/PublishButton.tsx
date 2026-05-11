import { CheckCircleOutlined, ErrorOutline, WarningAmberOutlined } from '@mui/icons-material';
import { Tooltip } from '@mui/material';
import Button from '@common/button/Button';
import { useFormatter } from '../../../../../components/i18n';
import ValidationErrorsTooltip from './ValidationErrorsTooltip';

interface ValidationError {
  type: string;
  message: string;
  path?: string;
}

interface ValidationStatus {
  published: boolean;
  version: number;
  validationErrors: ValidationError[];
  canPublish: boolean;
}

interface PublishButtonProps {
  validationStatus: ValidationStatus | null;
  onPublish: () => void;
  disabled?: boolean;
}

const PublishButton = ({ validationStatus, onPublish, disabled }: PublishButtonProps) => {
  const { t_i18n } = useFormatter();

  if (!validationStatus) {
    return null;
  }

  const { published, validationErrors, canPublish } = validationStatus;

  // Green: Published and no errors
  if (published && validationErrors.length === 0) {
    return (
      <Tooltip title={t_i18n('Workflow is published')}>
        <span>
          <Button
            startIcon={<CheckCircleOutlined />}
            variant="secondary"
            color="success"
            disabled
          >
            {t_i18n('Published')}
          </Button>
        </span>
      </Tooltip>
    );
  }

  // Red: Not published and has validation errors
  if (!canPublish && validationErrors.length > 0) {
    return (
      <ValidationErrorsTooltip errors={validationErrors}>
        <span>
          <Button
            startIcon={<ErrorOutline />}
            variant="secondary"
            color="error"
            disabled
          >
            {t_i18n('Cannot Publish')}
          </Button>
        </span>
      </ValidationErrorsTooltip>
    );
  }

  // Orange: Not published but can publish (no errors)
  return (
    <Tooltip title={t_i18n('Click to publish this workflow version')}>
      <span>
        <Button
          startIcon={<WarningAmberOutlined />}
          variant="secondary"
          color="warning"
          onClick={onPublish}
          disabled={disabled}
        >
          {t_i18n('Publish')}
        </Button>
      </span>
    </Tooltip>
  );
};

export default PublishButton;
