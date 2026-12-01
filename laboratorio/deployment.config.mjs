import { normalizeBasePath } from './server.mjs';

export const PUBLIC_LAB_URL = 'https://chat.saomanuel.sp.gov.br/lab/';

export function productionEnvironment(env = {}) {
  const url = new URL(env.PUBLIC_URL || PUBLIC_LAB_URL);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw new Error('PUBLIC_URL de produção deve usar HTTPS, sem credenciais, consulta ou fragmento.');
  const urlPath = normalizeBasePath(url.pathname);
  const basePath = normalizeBasePath(env.BASE_PATH ?? urlPath);
  if (basePath !== urlPath)
    throw new Error('BASE_PATH precisa corresponder ao caminho de PUBLIC_URL.');
  if (env.COOKIE_SECURE !== undefined && env.COOKIE_SECURE !== '1')
    throw new Error('A inicialização de produção exige COOKIE_SECURE=1. Para teste local, use demo:integracao.');
  return { NODE_ENV: 'production', PUBLIC_URL: `${url.origin}${basePath}/`, BASE_PATH: basePath, COOKIE_SECURE: '1' };
}
