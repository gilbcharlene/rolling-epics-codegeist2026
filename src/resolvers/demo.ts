import api, { route } from '@forge/api';
import { z } from 'zod';

const permissionsSchema = z.object({
  permissions: z.object({ ADMINISTER: z.object({ havePermission: z.boolean() }) }),
});

export const isDevelopmentEnvironment = (environmentType: string | undefined): boolean => environmentType?.toUpperCase() === 'DEVELOPMENT';

const isJiraAdmin = async (): Promise<boolean> => {
  try {
    const response = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
    if (!response.ok) {
      return false;
    }
    return permissionsSchema.parse(await response.json()).permissions.ADMINISTER.havePermission;
  } catch {
    return false;
  }
};

export const canUseDemoTools = async (environmentType: string | undefined): Promise<boolean> =>
  isDevelopmentEnvironment(environmentType) || (await isJiraAdmin());
