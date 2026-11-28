'use client';

import { apiClient } from '@/lib/api/client';
import { parseLimitInfo } from '@/lib/api/error-handler';
import { LimitReachedModal } from '@/components/subscription/limit-reached-modal';
import { OfflineBar } from '@bengo-hub/shared-ui-lib/offline';
import { useLimitModal } from '@/store/limit-modal';
import { useMe } from '@/hooks/useMe';
import { useAuthStore } from '@/store/auth';
import { AUTH_STORAGE_KEY } from '@/lib/auth/token-refresh';
import { watchSessionAcrossTabs } from '@bengo-hub/shared-ui-lib/auth';
import { useQueryClient } from '@tanstack/react-query';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { ReactNode, useEffect, useState } from 'react';
import { toast } from 'sonner';

const SUBSCRIPTIONS_UI_URL =
    process.env.NEXT_PUBLIC_SUBSCRIPTIONS_UI_URL || 'https://pricing.codevertexafrica.com';

export function AuthProvider({ children }: { children: ReactNode }) {
    const { status, initialize } = useAuthStore();
    const pathname = usePathname();
    const params = useParams();
    const router = useRouter();
    const orgSlug = params?.orgSlug as string;
    const session = useAuthStore((s) => s.session);
    const logout = useAuthStore((s) => s.logout);
    const { isError, error, isLoading: meLoading } = useMe(!!session);
    const queryClient = useQueryClient();

    const isAuthCallback = pathname?.includes('/auth');
    const isUnauthorizedPage = pathname?.endsWith('/unauthorized');

    // `ready` = initialize() has run and restored any persisted session. We must NOT decide to
    // redirect an "idle" user to pin-login until this completes, otherwise a page refresh bounces
    // an authenticated user to login before their stored session is rehydrated.
    const [ready, setReady] = useState(false);
    useEffect(() => {
        let active = true;
        initialize().finally(() => { if (active) setReady(true); });
        return () => { active = false; };
    }, [initialize]);

    // Another tab renewed or replaced the session: load it here and point the API client at the
    // new token, so this tab neither sends a rotated-away token nor writes its stale copy back.
    useEffect(
        () =>
            watchSessionAcrossTabs(AUTH_STORAGE_KEY, () => {
                void Promise.resolve(useAuthStore.persist.rehydrate()).then(() => {
                    const token = useAuthStore.getState().session?.accessToken;
                    if (token) apiClient.setAccessToken(token);
                });
            }),
        [],
    );

    // Auto-recover from stale-deploy ChunkLoadErrors: when a new build purges old JS chunks, a
    // client still running the old HTML 404s on a chunk. Reload ONCE (guarded against loops) to
    // pull the fresh build instead of showing a dead "page couldn't load" screen.
    useEffect(() => {
        function isChunkError(msg: string) {
            return /ChunkLoadError|Loading chunk [\d]+ failed|Loading CSS chunk|Failed to fetch dynamically imported module/i.test(msg);
        }
        function recover() {
            const KEY = 'lib-chunk-reload-at';
            const last = Number(sessionStorage.getItem(KEY) || 0);
            if (Date.now() - last < 15_000) return; // avoid reload loops
            sessionStorage.setItem(KEY, String(Date.now()));
            window.location.reload();
        }
        function onError(e: ErrorEvent) { if (isChunkError(e.message || '')) recover(); }
        function onRejection(e: PromiseRejectionEvent) {
            const r: any = e.reason;
            if (isChunkError(String(r?.message || r?.name || r || ''))) recover();
        }
        window.addEventListener('error', onError);
        window.addEventListener('unhandledrejection', onRejection);
        return () => {
            window.removeEventListener('error', onError);
            window.removeEventListener('unhandledrejection', onRejection);
        };
    }, []);

    // Register 401 handler: clear all caches and redirect to SSO.
    useEffect(() => {
        apiClient.setOn401(() => {
            const { status, lastAuthenticatedAt } = useAuthStore.getState();
            if (status === 'syncing' || status === 'loading') return;
            if (lastAuthenticatedAt && Date.now() - lastAuthenticatedAt < 15_000) return;
            queryClient.clear();
            void logout();
        });
        return () => apiClient.setOn401(null);
    }, [queryClient, logout]);

    // Wire 402 plan-limit-reached → limit modal
    useEffect(() => {
        apiClient.setOnLimitReached((data) => {
            const info = parseLimitInfo(data);
            if (info) useLimitModal.getState().show(info);
        });
        return () => apiClient.setOnLimitReached(null);
    }, []);

    // Wire 403 subscription/service errors → toast. Previously registered nowhere at all
    // (setOnSubscription403 existed on apiClient but no caller ever set a handler) — a
    // subscription_inactive/service_not_subscribed 403 on any API call other than /me silently
    // went unnoticed. service_not_subscribed (RequireServiceAccess) fires for a tenant whose
    // plan doesn't include "library" at all (e.g. a PowerSuite-only tenant reaching this app).
    useEffect(() => {
        apiClient.setOnSubscription403((data) => {
            const payload = (data ?? {}) as { code?: string; service_tag?: string; error?: string };
            const serviceTag = payload.code === 'service_not_subscribed' ? payload.service_tag : undefined;
            toast.error('Subscription required', {
                description: payload.error || 'Your plan does not cover this action.',
                action: {
                    label: 'Upgrade',
                    onClick: () =>
                        // Upgrades open the subscriptions billing page (owner, 28 November 2026).
                        window.open(`${SUBSCRIPTIONS_UI_URL}/billing?service=${serviceTag || 'library'}`, '_blank', 'noopener'),
                },
            });
        });
        return () => apiClient.setOnSubscription403(null);
    }, []);

    // Unauthenticated users land on the PIN login page by default (the desk/kiosk default),
    // which itself offers "Sign in with company account (SSO)". Never redirect straight to SSO.
    useEffect(() => {
        if (ready && status === 'idle' && !pathname?.includes('/auth') && !pathname?.includes('/pin-login') && orgSlug) {
            router.replace(`/${orgSlug}/pin-login`);
        }
    }, [ready, status, pathname, orgSlug, router]);

    useEffect(() => {
        if (!session || isUnauthorizedPage || meLoading) return;
        const statusCode = (error as { response?: { status?: number } })?.response?.status;
        if (isError && statusCode === 403 && orgSlug) {
            // Skip redirect for subscription 403 — let SubscriptionBanner handle it
            const data = (error as any)?.response?.data;
            if (data?.code === 'subscription_inactive' || data?.upgrade === true) return;
            router.replace(`/${orgSlug}/unauthorized`);
        }
    }, [session, isError, error, isUnauthorizedPage, meLoading, orgSlug, router]);

    const loading = !ready || status === 'loading' || (!!session && meLoading);
    if (loading && !isAuthCallback) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-background">
                <div className="animate-pulse text-muted-foreground">Initializing session...</div>
            </div>
        );
    }

    return (
        <>
            <OfflineBar availableOffline={['Browse catalog', 'View loans']} disabledOffline={['Checkout', 'Returns', 'Fine payments']} />
            {children}
            <LimitReachedModal />
        </>
    );
}
