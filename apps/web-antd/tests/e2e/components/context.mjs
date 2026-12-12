// Keep the real application request client, interceptors and API error handling.
export const useAppConfig = () => ({ apiURL: '/' });
export const useAccessStore = () => ({ accessToken: null });
export const useAuthStore = () => ({
  logout() {
    throw new Error('Unexpected logout');
  },
});
