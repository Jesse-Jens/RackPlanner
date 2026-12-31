import { LIBRARY, MODULE_LIBRARY } from '@rackplanner/library';
import { netboxModels, netboxModules } from '@rackplanner/library/netbox';
import type { BuiltIn } from './db/library.ts';

/** Everything that comes with the application: the templates and the models made from NetBox. */
export const builtIn = (): BuiltIn => ({
  models: [...LIBRARY, ...netboxModels()],
  modules: [...MODULE_LIBRARY, ...netboxModules()],
});
