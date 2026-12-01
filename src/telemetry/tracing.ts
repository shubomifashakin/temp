import { trace } from '@opentelemetry/api';

export const tracer = trace.getTracer('temp-api', '1.0.0');
