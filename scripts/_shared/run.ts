import { logger, type LogTag } from '../../src/core/logger';
import { toAppError } from '../../src/core/errors';
import type { Result } from '../../src/core/result';

export async function runScript<T>(tag: LogTag, task: () => Promise<Result<T>>): Promise<void> {
  logger.info(tag, 'job started');

  try {
    const result = await task();
    if (!result.success) {
      logger.error(tag, `job failed: ${result.error}`, result.details);
      process.exitCode = 1;
      return;
    }

    logger.info(tag, 'job finished', result.data);
  } catch (error) {
    const appError = toAppError(error, 'Unhandled script error');
    logger.error(tag, `job crashed: ${appError.message}`, appError.details);
    process.exitCode = 1;
  }
}
