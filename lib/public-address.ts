// 服务端抓任意网页时用：只允许公网地址。
import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
for (const [net, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
    ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) blocked.addSubnet(net, prefix, "ipv4");

/** IPv6 只放行全球单播 2000::/3（顺带挡掉回环、内网和各种映射 IPv4 的写法） */
export function isPublicAddress(address: string): boolean {
    const family = isIP(address);
    if (family === 4) return !blocked.check(address, "ipv4");
    return family === 6 && /^[23][0-9a-f]{3}:/i.test(address) && !/^2002:/i.test(address);
}
