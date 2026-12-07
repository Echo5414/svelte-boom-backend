import fetch from 'node-fetch';

interface SteamProfile {
  username: string;
  email: string;
  steamId: string;
  avatar: string;
}

const steamService = {
  async getProfile(steamId: string): Promise<SteamProfile> {
    const STEAM_API_KEY = process.env.STEAM_API_KEY;
    if (!STEAM_API_KEY) {
      throw new Error('STEAM_API_KEY is not configured');
    }
    
    try {
      const response = await fetch(
        `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${encodeURIComponent(STEAM_API_KEY)}&steamids=${encodeURIComponent(steamId)}`
      );

      if (!response.ok) {
        throw new Error(`Steam API responded with status ${response.status}`);
      }
      
      const data = await response.json();
      const player = data?.response?.players?.[0];
      
      if (!player) {
        throw new Error('Steam profile not found');
      }
      
      return {
        username: player.personaname,
        email: `${steamId}@steam.local`,
        steamId: player.steamid,
        avatar: player.avatarfull
      };
    } catch (error) {
      console.error('Steam API error:', error);
      throw new Error('Error fetching Steam profile');
    }
  }
};

export default steamService; 