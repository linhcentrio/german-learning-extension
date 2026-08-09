/**
 * DeutschMeister — Auth Manager
 * ================================
 * Google OAuth login via chrome.identity.
 * Manages user sessions with UserDB.
 */

const AUTH_LOG = '[DM-Auth]';

const AuthManager = {
    user: null,

    async init() {
        // Check if already logged in
        try {
            if (globalThis.UserDB) {
                await globalThis.UserDB.open();
                const profile = await globalThis.UserDB.getProfile();
                if (profile) {
                    this.user = profile;
                    console.log(AUTH_LOG, `✅ Restored session: ${profile.email}`);
                    return profile;
                }
            }
        } catch (e) {
            console.warn(AUTH_LOG, 'Failed to restore session:', e.message);
        }
        return null;
    },

    /**
     * Login via Google OAuth (chrome.identity)
     */
    async loginWithGoogle() {
        try {
            const token = await new Promise((resolve, reject) => {
                chrome.identity.getAuthToken({ interactive: true }, (token) => {
                    if (chrome.runtime.lastError) {
                        reject(new Error(chrome.runtime.lastError.message));
                        return;
                    }
                    resolve(token);
                });
            });

            // Fetch user info
            const resp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                headers: { 'Authorization': `Bearer ${token}` }
            });

            if (!resp.ok) throw new Error(`OAuth userinfo failed: ${resp.status}`);
            const userInfo = await resp.json();

            // Save to UserDB
            if (globalThis.UserDB) {
                await globalThis.UserDB.open();
                const profile = await globalThis.UserDB.login({
                    email: userInfo.email,
                    name: userInfo.name,
                    picture: userInfo.picture,
                    cefrLevel: 'A1'
                });
                this.user = profile;
            } else {
                this.user = {
                    email: userInfo.email,
                    name: userInfo.name,
                    avatar: userInfo.picture
                };
            }

            // Persist token
            await chrome.storage.local.set({
                dm_auth_token: token,
                dm_user_email: userInfo.email,
                dm_user_name: userInfo.name,
                dm_user_avatar: userInfo.picture
            });

            console.log(AUTH_LOG, `✅ Logged in: ${userInfo.email}`);
            return { success: true, user: this.user };

        } catch (e) {
            console.error(AUTH_LOG, '❌ Login failed:', e.message);
            return { success: false, error: e.message };
        }
    },

    /**
     * Login with email/password (stored locally — simple mode)
     */
    async loginLocal(email, displayName) {
        if (globalThis.UserDB) {
            await globalThis.UserDB.open();
            const profile = await globalThis.UserDB.login({
                email: email || 'local@deutschmeister',
                name: displayName || 'Học viên',
                cefrLevel: 'A1'
            });
            this.user = profile;
        }

        await chrome.storage.local.set({
            dm_user_email: email,
            dm_user_name: displayName
        });

        return { success: true, user: this.user };
    },

    /**
     * Logout
     */
    async logout() {
        try {
            // Revoke Google token if exists
            const data = await chrome.storage.local.get('dm_auth_token');
            if (data.dm_auth_token) {
                chrome.identity.removeCachedAuthToken({ token: data.dm_auth_token });
            }
        } catch (e) { }

        if (globalThis.UserDB) {
            await globalThis.UserDB.logout();
        }

        await chrome.storage.local.remove(['dm_auth_token', 'dm_user_email', 'dm_user_name', 'dm_user_avatar']);
        this.user = null;
        console.log(AUTH_LOG, '🔴 Logged out');
        return { success: true };
    },

    /**
     * Get current user
     */
    getUser() {
        return this.user;
    },

    isLoggedIn() {
        return !!this.user;
    }
};

// Export
if (typeof globalThis !== 'undefined') {
    globalThis.AuthManager = AuthManager;
}
