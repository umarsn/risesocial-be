import { trackingController } from '../../controllers/shared/trackingController.js';

export default async function trackingRoutes(fastify) {
  fastify.post('/ryls-lead', {
    handler: trackingController.trackRylsLead.bind(trackingController),
  });
  fastify.post('/event', {
    handler: trackingController.trackEvent.bind(trackingController),
  });
}

