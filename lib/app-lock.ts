// APK 里的应用锁机：原生部分在 android-lock/，这里只是调用
export type LockStatus = { enabled: boolean; packages: string[]; endsAt: number };
export type InstalledApp = { pkg: string; label: string };

type AppLockPlugin = {
    status(): Promise<LockStatus>;
    listApps(): Promise<{ apps: InstalledApp[] }>;
    setPackages(options: { packages: string[] }): Promise<LockStatus>;
    start(options: { minutes: number }): Promise<LockStatus>;
    stop(): Promise<LockStatus>;
    openAccessibility(): Promise<void>;
    openAppDetails(): Promise<void>;
};

type CapacitorWindow = Window & {
    Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { AppLock?: AppLockPlugin } };
};

const capacitor = () => typeof window === "undefined" ? undefined : (window as CapacitorWindow).Capacitor;

export const isNativeApk = () => capacitor()?.isNativePlatform?.() === true;
export const getAppLock = () => capacitor()?.Plugins?.AppLock ?? null;
