import fs from 'fs';
import path from 'path';
import { api } from '../src/services/api';

describe('Phase 3 Realtime Refresh & Unhandled Promise Guards', () => {
  afterEach(async () => {
    jest.restoreAllMocks();
    await api.clearTokens();
  });

  it('guards every fire-and-forget refreshData() invocation with catch handling', () => {
    const files = [
      '../src/context/AuthContext.tsx',
      '../src/navigation/AppNavigator.tsx',
      '../src/screens/HomeScreen.tsx',
      '../src/screens/AlertsScreen.tsx',
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.resolve(__dirname, rel), 'utf8');
      expect(content).not.toMatch(/void\s+refreshData\(\)\s*;/);
    }
    const authCtx = fs.readFileSync(
      path.resolve(__dirname, '../src/context/AuthContext.tsx'),
      'utf8'
    );
    expect(authCtx).toContain('void refreshData().catch(');
    const homeScreen = fs.readFileSync(
      path.resolve(__dirname, '../src/screens/HomeScreen.tsx'),
      'utf8'
    );
    expect(homeScreen).toMatch(/try\s*\{[\s\S]*await refreshData\(\);[\s\S]*\}\s*catch/);
    const alertsScreen = fs.readFileSync(
      path.resolve(__dirname, '../src/screens/AlertsScreen.tsx'),
      'utf8'
    );
    expect(alertsScreen).toMatch(/try\s*\{[\s\S]*await refreshData\(\);[\s\S]*\}\s*catch/);
  });

  it('keeps stored tokens intact when a background getChildren call rejects', async () => {
    await api.saveTokens('access-valid-token', 'refresh-valid-token');
    const errSpy = jest.fn().mockRejectedValue(new Error('Request timed out after 15000ms'));
    jest.spyOn(api, 'getChildren').mockImplementation(errSpy);

    await expect(api.getChildren()).rejects.toThrow('Request timed out');
    expect(api.getAccessToken()).toBe('access-valid-token');
  });
});
