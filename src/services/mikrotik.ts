import { RouterOS } from 'mikrotik';

interface MikroTikConfig {
  host: string;
  port: number;
  username: string;
  password: string;
  useSSL?: boolean;
}

class MikroTikService {
  private mockData: any = {
    activeUsers: [],
    pppSecrets: []
  };

  async connect(config: MikroTikConfig) {
    if (process.env.MOCK_MIKROTIK === 'true') {
      return this.mockConnect(config);
    }
    return this.realConnect(config);
  }

  private async mockConnect(config: MikroTikConfig) {
    // Simulate connection test
    return {
      success: true,
      identity: 'MikroTik RouterOS Mock',
      version: '7.12.1',
      uptime: '2d 14:30:45',
      cpu: '12%',
      memory: '45%'
    };
  }

  private async realConnect(config: MikroTikConfig) {
    try {
      const conn = new RouterOS({
        host: config.host,
        user: config.username,
        password: config.password,
        port: config.port || 8728,
        timeout: 10000
      });

      await conn.connect();
      const identity = await conn.write('/system/identity/print');
      const resources = await conn.write('/system/resource/print');
      conn.close();

      return {
        success: true,
        identity: identity[0]?.name || 'Unknown',
        version: resources[0]?.version || 'Unknown',
        uptime: resources[0]?.uptime || 'Unknown',
        cpu: resources[0]?.['cpu-load'] + '%' || 'Unknown',
        memory: Math.round((resources[0]?.['free-memory'] / resources[0]?.['total-memory']) * 100) + '%' || 'Unknown'
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message
      };
    }
  }

  async createPPPUser(routerConfig: MikroTikConfig, userData: any) {
    if (process.env.MOCK_MIKROTIK === 'true') {
      return this.mockCreatePPPUser(userData);
    }
    return this.realCreatePPPUser(routerConfig, userData);
  }

  private async mockCreatePPPUser(userData: any) {
    this.mockData.pppSecrets.push({
      name: userData.username,
      password: userData.password,
      profile: userData.profile,
      service: 'pppoe',
      disabled: false
    });
    return { success: true, message: 'PPP user created successfully' };
  }

  private async realCreatePPPUser(routerConfig: MikroTikConfig, userData: any) {
    try {
      const conn = new RouterOS({
        host: routerConfig.host,
        user: routerConfig.username,
        password: routerConfig.password,
        port: routerConfig.port || 8728
      });

      await conn.connect();
      
      // Create PPP secret
      await conn.write('/ppp/secret/add', [
        `=name=${userData.username}`,
        `=password=${userData.password}`,
        `=profile=${userData.profile}`,
        '=service=pppoe'
      ]);

      conn.close();
      return { success: true, message: 'PPP user created successfully' };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }

  async getActiveSessions(routerConfig: MikroTikConfig) {
    if (process.env.MOCK_MIKROTIK === 'true') {
      return this.mockGetActiveSessions();
    }
    return this.realGetActiveSessions(routerConfig);
  }

  private async mockGetActiveSessions() {
    return [
      {
        id: '*1',
        name: 'user1',
        service: 'pppoe',
        callerId: 'AA:BB:CC:DD:EE:01',
        address: '10.0.0.100',
        uptime: '1h 30m',
        encoding: ''
      },
      {
        id: '*2',
        name: 'user2',
        service: 'pppoe',
        callerId: 'AA:BB:CC:DD:EE:02',
        address: '10.0.0.101',
        uptime: '45m',
        encoding: ''
      }
    ];
  }

  private async realGetActiveSessions(routerConfig: MikroTikConfig) {
    try {
      const conn = new RouterOS({
        host: routerConfig.host,
        user: routerConfig.username,
        password: routerConfig.password,
        port: routerConfig.port || 8728
      });

      await conn.connect();
      const sessions = await conn.write('/ppp/active/print');
      conn.close();

      return sessions;
    } catch (error: any) {
      throw new Error(`Failed to get active sessions: ${error.message}`);
    }
  }

  async disconnectSession(routerConfig: MikroTikConfig, sessionId: string) {
    if (process.env.MOCK_MIKROTIK === 'true') {
      return { success: true, message: 'Session disconnected' };
    }
    
    try {
      const conn = new RouterOS({
        host: routerConfig.host,
        user: routerConfig.username,
        password: routerConfig.password,
        port: routerConfig.port || 8728
      });

      await conn.connect();
      await conn.write('/ppp/active/remove', [`=numbers=${sessionId}`]);
      conn.close();

      return { success: true, message: 'Session disconnected successfully' };
    } catch (error: any) {
      throw new Error(`Failed to disconnect session: ${error.message}`);
    }
  }

  async updatePPPUser(routerConfig: MikroTikConfig, username: string, updates: any) {
    if (process.env.MOCK_MIKROTIK === 'true') {
      return { success: true, message: 'PPP user updated' };
    }

    try {
      const conn = new RouterOS({
        host: routerConfig.host,
        user: routerConfig.username,
        password: routerConfig.password,
        port: routerConfig.port || 8728
      });

      await conn.connect();
      
      const commands = [`=numbers=${username}`];
      if (updates.password) commands.push(`=password=${updates.password}`);
      if (updates.profile) commands.push(`=profile=${updates.profile}`);
      if (updates.disabled !== undefined) commands.push(`=disabled=${updates.disabled}`);

      await conn.write('/ppp/secret/set', commands);
      conn.close();

      return { success: true, message: 'PPP user updated successfully' };
    } catch (error: any) {
      throw new Error(`Failed to update PPP user: ${error.message}`);
    }
  }

  async deletePPPUser(routerConfig: MikroTikConfig, username: string) {
    if (process.env.MOCK_MIKROTIK === 'true') {
      return { success: true, message: 'PPP user deleted' };
    }

    try {
      const conn = new RouterOS({
        host: routerConfig.host,
        user: routerConfig.username,
        password: routerConfig.password,
        port: routerConfig.port || 8728
      });

      await conn.connect();
      await conn.write('/ppp/secret/remove', [`=numbers=${username}`]);
      conn.close();

      return { success: true, message: 'PPP user deleted successfully' };
    } catch (error: any) {
      throw new Error(`Failed to delete PPP user: ${error.message}`);
    }
  }
}

export const mikrotikService = new MikroTikService();