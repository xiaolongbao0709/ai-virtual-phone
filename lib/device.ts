// APK 里的手机能力（android-device/ 插件）：健康数据和系统闹钟
export type HealthDay = { date: string; steps?: number; sleepMinutes?: number; heartRate?: number };
export type ScreenTime = { granted: boolean; apps?: { pkg: string; ms: number }[] };
export type PetStatus = { supported: boolean; permitted: boolean; running: boolean };
export type Health = { supported: boolean; granted: boolean; days?: HealthDay[] };

type DevicePlugin = {
    health(): Promise<Health>;
    requestHealth(): Promise<Health>;
    screenTime?(): Promise<ScreenTime>;
    openUsageAccess(): Promise<void>;
    petStatus?(): Promise<PetStatus>;
    openOverlaySettings(): Promise<void>;
    startPet(options: { name: string; avatar: string; lines: string[] }): Promise<void>;
    stopPet(): Promise<void>;
    setAlarm(options: { hour: number; minute: number; message: string }): Promise<void>;
};

export const getDevice = () => typeof window === "undefined" ? null
    : (window as Window & { Capacitor?: { Plugins?: { FloatDevice?: DevicePlugin } } }).Capacitor?.Plugins?.FloatDevice ?? null;
