import { DEFAULT_SETTINGS, type SessionInfo, type Settings } from '@rackplanner/schema';
import { create } from 'zustand';
import { request, whenSignedOut } from './api.ts';
import { clearQueues } from './queue-db.ts';

interface Session {
  status: 'loading' | 'ready' | 'failed';
  info: SessionInfo | null;
  refresh(): Promise<void>;
  signOut(): Promise<void>;
}

export const useSession = create<Session>()((set, get) => ({
  status: 'loading',
  info: null,

  async refresh() {
    const result = await request<SessionInfo>('GET', '/session');
    if (result.ok) set({ info: result.data, status: 'ready' });
    else if (!get().info) set({ status: 'failed' });
  },

  async signOut() {
    // Nothing of a customer stays behind on this device.
    await clearQueues().catch(() => {});
    if (get().info?.authMode === 'cloudflare-access') return window.location.assign('/cdn-cgi/access/logout');
    await request('POST', '/auth/sign-out');
    await get().refresh();
  },
}));

whenSignedOut(() => {
  const { info } = useSession.getState();
  if (!info?.user) return;
  // Cloudflare Access shows its own sign-in page, but only for a page and not for a request.
  if (info.authMode === 'cloudflare-access') window.location.reload();
  else useSession.setState({ info: { ...info, user: null } });
});

export const settingsNow = (): Settings => useSession.getState().info?.settings ?? DEFAULT_SETTINGS;
export const useSettings = (): Settings => useSession((s) => s.info?.settings ?? DEFAULT_SETTINGS);

export function useRole() {
  const role = useSession((s) => s.info?.user?.role);
  return {
    isAdmin: role === 'admin',
    canEdit: role === 'admin' || role === 'technician',
  };
}
