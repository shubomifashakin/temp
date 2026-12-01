import { metrics } from '@opentelemetry/api';

const meter = metrics.getMeter('temp-api');

/** Files uploaded, by lifetime option. */
export const filesUploadedCounter = meter.createCounter('files.uploaded', {
  description: 'Total number of files uploaded',
  unit: '{file}',
});

/** Size of uploaded files, by lifetime option. */
export const fileUploadSizeHistogram = meter.createHistogram(
  'files.upload.size',
  {
    description: 'Size of files uploaded',
    unit: 'By',
    advice: {
      explicitBucketBoundaries: [1024, 1024 * 1024, 1024 * 1024 * 1024],
    },
  },
);

/** Share links created. */
export const linksCreatedCounter = meter.createCounter('links.created', {
  description: 'Total number of links created',
  unit: '{link}',
});
