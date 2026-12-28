import { ADMIN_UI_OPS_HELPERS_JS } from './admin-ui/ops/helpers.js';
import { ADMIN_UI_OPS_EXECUTION_JS } from './admin-ui/ops/execution.js';
import { ADMIN_UI_OPS_DEVICES_UPDATES_JS } from './admin-ui/ops/devices-updates.js';
import { ADMIN_UI_OPS_USERS_AUDIT_JS } from './admin-ui/ops/users-audit.js';
import { ADMIN_UI_OPS_DIAGNOSTICS_JS } from './admin-ui/ops/diagnostics.js';

export const ADMIN_UI_PAGES_OPS_JS = [
  ADMIN_UI_OPS_HELPERS_JS,
  ADMIN_UI_OPS_EXECUTION_JS,
  ADMIN_UI_OPS_DEVICES_UPDATES_JS,
  ADMIN_UI_OPS_USERS_AUDIT_JS,
  ADMIN_UI_OPS_DIAGNOSTICS_JS,
].join('\n');
