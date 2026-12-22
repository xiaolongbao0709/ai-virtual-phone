export type Provider = "amap" | "google";
export type MapConfig = { provider: Provider; key: string; code: string; gkey: string };
export type Poi = { id: string; name: string; address: string; pos: any; city?: string };
export type Mode = "drive" | "transit" | "ride" | "walk";
type Point = { name: string; lng: number; lat: number };
export type RouteData = { provider: Provider; mode: Mode; summary: string; steps: string[]; from: Point; to: Point; path: [number, number][] };
export type Plan = { summary: string; steps: string[]; data: RouteData };
// 卡片要存进聊天记录，路线点抽稀到约 200 个
const thin = <T,>(a: T[]) => a.filter((_, i) => i % Math.ceil(a.length / 200 || 1) === 0 || i === a.length - 1);
export type MapEngine = {
    locate(): Promise<void>;
    search(word: string, nearby?: boolean): Promise<Poi[]>; // nearby：只找当前位置 3 公里内
    show(p: Poi): void;
    /** from 为 null 表示从当前位置出发 */
    route(from: Poi | null, to: Poi, mode: Mode): Promise<Plan>;
    destroy(): void;
};

const scripts: Partial<Record<Provider, Promise<void>>> = {};
export const sdkLoaded = () => Object.keys(scripts).length > 0;
function loadScript(id: Provider, src: string) {
    return scripts[id] ??= new Promise<void>((resolve, reject) => {
        const s = document.createElement("script");
        s.src = src;
        s.onload = () => resolve();
        s.onerror = () => { delete scripts[id]; s.remove(); reject(new Error("网络错误")); };
        document.head.appendChild(s);
    });
}
const summary = (p: Poi, meters: number, seconds: number) => `到${p.name}：${(meters / 1000).toFixed(1)} 公里，约 ${Math.ceil(seconds / 60)} 分钟`;

async function amap(el: HTMLElement, c: MapConfig): Promise<MapEngine> {
    const w = window as any;
    w._AMapSecurityConfig = { securityJsCode: c.code };
    await loadScript("amap", `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(c.key)}&plugin=AMap.PlaceSearch,AMap.Geolocation,AMap.Driving,AMap.Walking,AMap.Riding,AMap.Transfer`);
    const A = w.AMap;
    if (!A) throw new Error("密钥无效");
    const map = new A.Map(el, { zoom: 11 });
    const geo = new A.Geolocation({ enableHighAccuracy: true, timeout: 10000 });
    map.addControl(geo);
    let here: any = null;
    let line: any = null;
    const clear = () => { line?.clear(); line = null; map.clearMap(); };
    return {
        locate: () => new Promise((resolve, reject) => geo.getCurrentPosition((status: string, res: any) => {
            if (status !== "complete") return reject(new Error("定位失败，请检查定位权限（需要 HTTPS）"));
            here = res.position;
            map.setZoomAndCenter(15, here);
            resolve();
        })),
        search: (word, nearby) => new Promise((resolve, reject) => {
            if (nearby && !here) return reject(new Error("请先点定位按钮，再搜附近"));
            const service = new A.PlaceSearch({ pageSize: 10 });
            const done = (status: string, res: any) => {
            if (status === "error") return reject(new Error("搜索失败，请检查密钥和安全密钥"));
            const pois = status === "complete" ? res.poiList.pois : [];
            resolve(pois.filter((p: any) => p.location).map((p: any) => ({ id: p.id, name: p.name, address: String(p.address || ""), pos: p.location, city: p.citycode })));
            };
            if (nearby) service.searchNearBy(word, here, 3000, done); else service.search(word, done);
        }),
        show: p => { clear(); map.add(new A.Marker({ position: p.pos, title: p.name })); map.setZoomAndCenter(16, p.pos); },
        route: async (from, to, mode) => {
            const start = from?.pos ?? here;
            if (!start) throw new Error("还没定位成功，请填写出发点");
            const city = from?.city || to.city;
            if (mode === "transit" && !city) throw new Error("公交规划需要填写具体的出发点");
            clear();
            line = new A[{ drive: "Driving", transit: "Transfer", ride: "Riding", walk: "Walking" }[mode]]({ map, city, cityd: to.city });
            return new Promise((resolve, reject) => line.search(start, to.pos, (status: string, res: any) => {
                const r = status === "complete" ? (res.routes || res.plans)?.[0] : null;
                if (!r) return reject(new Error("没有规划出路线"));
                const steps = (r.steps || r.rides || r.segments || []).map((x: any) => x.instruction).filter(Boolean);
                const raw = (r.steps || r.rides || r.segments || []).flatMap((x: any) => x.path || x.transit?.path || []);
                const path = thin<any>(raw).map((p: any): [number, number] => [p.lng, p.lat]);
                const text = summary(to, r.distance, r.time);
                const s = start.lng !== undefined ? start : { lng: path[0]?.[0], lat: path[0]?.[1] };
                resolve({ summary: text, steps, data: { provider: "amap", mode, summary: text, steps, path, from: { name: from?.name || "我的位置", lng: s.lng, lat: s.lat }, to: { name: to.name, lng: to.pos.lng, lat: to.pos.lat } } });
            }));
        },
        destroy: () => map.destroy(),
    };
}

// 谷歌的坐标有时是方法，有时是数值
const num = (v: any): number => typeof v === "function" ? v() : v;

async function google(el: HTMLElement, c: MapConfig): Promise<MapEngine> {
    const w = window as any;
    const ready = new Promise<void>(resolve => { if (w.google?.maps?.importLibrary) resolve(); else w.__gmReady = resolve; });
    await loadScript("google", `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(c.gkey)}&loading=async&callback=__gmReady`);
    await ready;
    const g = w.google.maps;
    const { Map } = await g.importLibrary("maps");
    const map = new Map(el, { center: { lat: 35, lng: 105 }, zoom: 4, streetViewControl: false, mapTypeControl: false });
    let here: any = null;
    let shapes: any[] = [];
    const clear = () => { shapes.forEach(s => s.setMap(null)); shapes = []; };
    return {
        locate: () => new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(
            res => {
                here = { lat: res.coords.latitude, lng: res.coords.longitude };
                map.setCenter(here);
                map.setZoom(15);
                resolve();
            },
            () => reject(new Error("定位失败，请检查定位权限（需要 HTTPS）")),
            { enableHighAccuracy: true, timeout: 10000 },
        )),
        search: async (word, nearby) => {
            if (nearby && !here) throw new Error("请先点定位按钮，再搜附近");
            const { Place } = await g.importLibrary("places");
            const { places } = await Place.searchByText({ textQuery: word, fields: ["id", "displayName", "formattedAddress", "location"], maxResultCount: 10, locationBias: nearby ? { center: here, radius: 3000 } : map.getCenter() });
            return places.map((p: any) => ({ id: p.id, name: p.displayName, address: p.formattedAddress || "", pos: p.location }));
        },
        show: p => { clear(); shapes = [new g.Marker({ map, position: p.pos, title: p.name })]; map.setCenter(p.pos); map.setZoom(16); },
        route: async (from, to, mode) => {
            const origin = from?.pos ?? here;
            if (!origin) throw new Error("还没定位成功，请填写出发点");
            const { Route } = await g.importLibrary("routes");
            const travelMode = { drive: "DRIVING", transit: "TRANSIT", ride: "BICYCLING", walk: "WALKING" }[mode];
            const { routes } = await Route.computeRoutes({ origin, destination: to.pos, travelMode, fields: ["path", "legs", "distanceMeters", "durationMillis", "viewport"] });
            const r = routes?.[0];
            if (!r) throw new Error("没有规划出路线");
            clear();
            shapes = r.createPolylines();
            shapes.forEach(s => s.setMap(map));
            if (r.viewport) map.fitBounds(r.viewport);
            const steps = (r.legs?.[0]?.steps || []).map((x: any) => x.transitDetails?.transitLine
                ? `乘坐 ${x.transitDetails.transitLine.shortName || x.transitDetails.transitLine.name}`
                : x.instructions).filter(Boolean);
            const path = thin<any>(r.path || []).map((p: any): [number, number] => [num(p.lng), num(p.lat)]);
            const text = summary(to, r.distanceMeters, r.durationMillis / 1000);
            return { summary: text, steps, data: { provider: "google", mode, summary: text, steps, path, from: { name: from?.name || "我的位置", lng: num(origin.lng), lat: num(origin.lat) }, to: { name: to.name, lng: num(to.pos.lng), lat: num(to.pos.lat) } } };
        },
        destroy: () => { clear(); el.innerHTML = ""; },
    };
}

export const createEngine = (el: HTMLElement, c: MapConfig) => (c.provider === "google" ? google : amap)(el, c);
export const hasKey = (c: MapConfig) => c.provider === "google" ? !!c.gkey : !!(c.key && c.code);
