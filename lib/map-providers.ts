export type Provider = "amap" | "google";
export type MapConfig = { provider: Provider; key: string; code: string; gkey: string };
export type Poi = { id: string; name: string; address: string; pos: any; city?: string; meters?: number };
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
    /** 把搜索结果按序号标在地图上，点标记回调对应地点 */
    pins(pois: Poi[], onPick: (p: Poi) => void): void;
    /** 点地图空白处时回调点中的地点 */
    onTap(handler: (spot: () => Promise<Poi>) => void): void;
    /** 定位并返回当前所在的地点 */
    mine(): Promise<Poi>;
    /** 去掉地图上的标记和路线 */
    clear(): void;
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
export const distanceText = (m: number) => m < 1000 ? `${Math.round(m)} 米` : `${(m / 1000).toFixed(1)} 公里`;
const timeText = (seconds: number) => {
    const min = Math.ceil(seconds / 60);
    return min < 60 ? `${min} 分钟` : `${Math.floor(min / 60)} 小时${min % 60 ? ` ${min % 60} 分钟` : ""}`;
};
const summary = (p: Poi, meters: number, seconds: number) => `到${p.name}：${distanceText(meters)}，约 ${timeText(seconds)}`;
// 两点直线距离（米）
function straight(a: any, b: any) {
    const rad = (v: any) => num(v) * Math.PI / 180;
    const h = Math.sin((rad(b.lat) - rad(a.lat)) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin((rad(b.lng) - rad(a.lng)) / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

// 浏览器定位：高精度拿不到时退回网络定位，失败时说清具体原因
async function browserPosition(): Promise<GeolocationCoordinates> {
    if (!window.isSecureContext) throw new Error("定位只能在 https 网址下使用");
    if (!navigator.geolocation) throw new Error("当前浏览器不支持定位");
    const get = (high: boolean) => new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: high, timeout: high ? 8000 : 15000, maximumAge: 60000 }));
    try {
        return (await get(true).catch(e => { if (e.code === 1) throw e; return get(false); })).coords;
    } catch (e) {
        const code = (e as GeolocationPositionError).code;
        throw new Error(code === 1 ? "定位被拒绝：请给浏览器或应用本身开定位权限，并允许本网站定位"
            : code === 3 ? "定位超时：请到信号好的地方，或打开手机的精确定位后再试"
            : "手机没有返回位置：请确认系统定位开关和 Wi-Fi、移动网络已打开");
    }
}

async function amap(el: HTMLElement, c: MapConfig): Promise<MapEngine> {
    const w = window as any;
    w._AMapSecurityConfig = { securityJsCode: c.code };
    await loadScript("amap", `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(c.key)}&plugin=AMap.PlaceSearch,AMap.Geolocation,AMap.Driving,AMap.Walking,AMap.Riding,AMap.Transfer,AMap.Geocoder`);
    const A = w.AMap;
    if (!A) throw new Error("密钥无效");
    const map = new A.Map(el, { zoom: 11 });
    const geo = new A.Geolocation({ enableHighAccuracy: true, timeout: 10000 });
    map.addControl(geo);
    let here: any = null;
    let line: any = null;
    const clear = () => { line?.clear(); line = null; map.clearMap(); };
    let pinned: Poi[] = [];
    // 坐标反查地名；查不到时用坐标兜底
    const spot = (pos: any) => new Promise<Poi>(resolve => new A.Geocoder({ extensions: "all" }).getAddress(pos, (status: string, res: any) => {
        const r = status === "complete" ? res.regeocode : null;
        const address = r?.formattedAddress || `${pos.lng.toFixed(5)}, ${pos.lat.toFixed(5)}`;
        resolve({ id: `spot-${pos.lng},${pos.lat}`, name: r?.pois?.[0]?.name || r?.formattedAddress || "地图选点", address, pos, city: r?.addressComponent?.citycode });
    }));
    return {
        onTap: handler => map.on("click", (e: any) => handler(() => spot(e.lnglat))),
        async mine() { await this.locate(); return spot(here); },
        clear: () => { pinned = []; clear(); },
        pins: (pois, onPick) => {
            clear();
            pinned = pois;
            const markers = pois.map((p, i) => {
                const marker = new A.Marker({ position: p.pos, title: p.name, label: { content: String(i + 1), direction: "top" } });
                marker.on("click", () => onPick(p));
                return marker;
            });
            if (!markers.length) return;
            map.add(markers);
            map.setFitView(markers, false, [110, Math.round(el.clientHeight * 0.55), 40, 40]);
        },
        locate: async () => {
            let found = await new Promise<any>(resolve => geo.getCurrentPosition((status: string, res: any) => resolve(status === "complete" ? res.position : null)));
            if (!found) {
                // 高德定位失败时改用浏览器定位，坐标要从 GPS 转成高德坐标
                const { longitude, latitude } = await browserPosition();
                found = await new Promise((resolve, reject) => A.convertFrom([longitude, latitude], "gps", (status: string, res: any) =>
                    status === "complete" && res.locations?.[0] ? resolve(res.locations[0]) : reject(new Error("坐标转换失败，请检查高德密钥和安全密钥"))));
                map.add(new A.Marker({ position: found, title: "我的位置" }));
            }
            here = found;
            map.setZoomAndCenter(15, here);
        },
        search: (word, nearby) => new Promise((resolve, reject) => {
            if (nearby && !here) return reject(new Error("请先点定位按钮，再搜附近"));
            const service = new A.PlaceSearch({ pageSize: 10 });
            const done = (status: string, res: any) => {
            if (status === "error") return reject(new Error("搜索失败，请检查密钥和安全密钥"));
            const pois = status === "complete" ? res.poiList.pois : [];
            resolve(pois.filter((p: any) => p.location).map((p: any) => ({ id: p.id, name: p.name, address: String(p.address || ""), pos: p.location, city: p.citycode, meters: here ? straight(here, p.location) : undefined })));
            };
            if (nearby) service.searchNearBy(word, here, 3000, done); else service.search(word, done);
        }),
        show: p => { if (!pinned.includes(p)) { pinned = []; clear(); map.add(new A.Marker({ position: p.pos, title: p.name })); } map.setZoomAndCenter(16, p.pos); },
        route: async (from, to, mode) => {
            const start = from?.pos ?? here;
            if (!start) throw new Error("还没定位成功，请填写出发点");
            const city = from?.city || to.city;
            if (mode === "transit" && !city) throw new Error("公交规划需要填写具体的出发点");
            pinned = [];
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
    let pinned: Poi[] = [];
    const spot = async (pos: any): Promise<Poi> => {
        const at = `${num(pos.lng).toFixed(5)}, ${num(pos.lat).toFixed(5)}`;
        let address = "";
        try {
            const { Geocoder } = await g.importLibrary("geocoding");
            address = (await new Geocoder().geocode({ location: pos })).results?.[0]?.formatted_address || "";
        } catch { /* 密钥没开 Geocoding API 时只显示坐标 */ }
        return { id: `spot-${at}`, name: address || "地图选点", address: address || at, pos };
    };
    return {
        onTap: handler => map.addListener("click", (e: any) => { e.stop?.(); handler(() => spot(e.latLng)); }),
        async mine() { await this.locate(); return spot(here); },
        clear: () => { pinned = []; clear(); },
        pins: (pois, onPick) => {
            clear();
            pinned = pois;
            if (!pois.length) return;
            const bounds = new g.LatLngBounds();
            shapes = pois.map((p, i) => {
                const marker = new g.Marker({ map, position: p.pos, title: p.name, label: String(i + 1) });
                marker.addListener("click", () => onPick(p));
                bounds.extend(p.pos);
                return marker;
            });
            map.fitBounds(bounds, { top: 110, bottom: Math.round(el.clientHeight * 0.55), left: 40, right: 40 });
        },
        locate: async () => {
            const { latitude, longitude } = await browserPosition();
            here = { lat: latitude, lng: longitude };
            map.setCenter(here);
            map.setZoom(15);
        },
        search: async (word, nearby) => {
            if (nearby && !here) throw new Error("请先点定位按钮，再搜附近");
            const { Place } = await g.importLibrary("places");
            const { places } = await Place.searchByText({ textQuery: word, fields: ["id", "displayName", "formattedAddress", "location"], maxResultCount: 10, locationBias: nearby ? { center: here, radius: 3000 } : map.getCenter() });
            return places.map((p: any) => ({ id: p.id, name: p.displayName, address: p.formattedAddress || "", pos: p.location, meters: here && p.location ? straight(here, p.location) : undefined }));
        },
        show: p => { if (!pinned.includes(p)) { pinned = []; clear(); shapes = [new g.Marker({ map, position: p.pos, title: p.name })]; } map.setCenter(p.pos); map.setZoom(16); },
        route: async (from, to, mode) => {
            const origin = from?.pos ?? here;
            if (!origin) throw new Error("还没定位成功，请填写出发点");
            const { Route } = await g.importLibrary("routes");
            const travelMode = { drive: "DRIVING", transit: "TRANSIT", ride: "BICYCLING", walk: "WALKING" }[mode];
            const { routes } = await Route.computeRoutes({ origin, destination: to.pos, travelMode, fields: ["path", "legs", "distanceMeters", "durationMillis", "viewport"] });
            const r = routes?.[0];
            if (!r) throw new Error("没有规划出路线");
            pinned = [];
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
