import { productionEnvironment } from '../deployment.config.mjs';
import { startServerFromEnvironment } from '../server.mjs';

try {
  const settings = productionEnvironment(process.env);
  console.log(`Endereço público preparado: ${settings.PUBLIC_URL}`);
  Object.assign(process.env, settings);
  startServerFromEnvironment(process.env, { demo: false });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
