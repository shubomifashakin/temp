import { trace, Span, SpanStatusCode } from '@opentelemetry/api';

import { makeError } from '../common';

export const tracer = trace.getTracer('temp-api', '1.0.0');

export function markSpanFailed(span: Span, error: unknown) {
  const err = makeError(error);

  span.recordException(err);

  span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
}
