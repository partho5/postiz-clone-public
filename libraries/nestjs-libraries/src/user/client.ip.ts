// Audience info and sign-in: the caller's public address behind the proxies of this deployment.
import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { BlockList, isIP } from 'net';

// A list of address ranges, each written as `network/prefix`.
const rangesOf = (ranges: string[]) => {
  const list = new BlockList();
  for (const range of ranges) {
    const [network, prefix] = range.split('/');
    list.addSubnet(network, Number(prefix), isIP(network) === 6 ? 'ipv6' : 'ipv4');
  }
  return list;
};

// Private, loopback and link-local networks: the container's nginx and the Caddy or host nginx in front of it.
const PRIVATE = rangesOf([
  '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16',
  '::1/128', 'fc00::/7', 'fe80::/10',
]);

// Cloudflare's published ranges (cloudflare.com/ips), a hop too when the domain is proxied through Cloudflare.
const CLOUDFLARE = rangesOf([
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
  '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
  '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
  '2a06:98c0::/29', '2c0f:f248::/32',
]);

// Whether an address is in one of the ranges of the list.
const isIn = (list: BlockList, ip: string) =>
  list.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');

// Whether an address belongs to a private, loopback or link-local network.
export const isPrivateIp = (ip: string) => isIn(PRIVATE, ip);

// The caller's address. Each proxy appends the address it was called from to `X-Forwarded-For`, and a caller can
// write anything before that, so the header is read from the right: the first address that is not one of our proxies.
// A caller on a private network has none, and gets the first address of the header; no header: the socket's.
export const clientIpOf = (req: {
  headers?: Record<string, unknown>;
  ip?: string;
}): string | undefined => {
  const chain = String(req.headers?.['x-forwarded-for'] ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => isIP(part));
  for (let i = chain.length - 1; i >= 0; i--) {
    if (!isPrivateIp(chain[i]) && !isIn(CLOUDFLARE, chain[i])) {
      return chain[i];
    }
  }
  return chain[0] ?? req.ip;
};

// The caller's address as a route parameter.
export const ClientIp = createParamDecorator(
  (data: unknown, ctx: ExecutionContext) =>
    clientIpOf(ctx.switchToHttp().getRequest())
);
