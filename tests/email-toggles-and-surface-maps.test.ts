import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMAIL_NOTIFICATION_CATEGORIES,
  getManagedNotificationKeyForTemplate,
  resolveEmailNotificationSettingsFromDefaults,
} from '@/lib/settings/email-notifications';
import {
  buildSurfaceMapToken,
  verifySurfaceMapToken,
} from '@/lib/surface-maps/shared-map';

test('occupancyExpirationAlerts defaults to false while keeping existing briefing defaults intact', () => {
  const settings = resolveEmailNotificationSettingsFromDefaults({}, 'org_seepoint_default');
  assert.equal(settings.occupancyExpirationAlerts, false);
  assert.equal(settings.workerDailyBriefing, true);
  assert.equal(settings.workerPlanChanges, true);
  assert.equal(settings.managerMorningDigest, true);
  assert.equal(settings.ownerExecutiveDigest, true);
  assert.equal(settings.checkoutApprovalEmails, true);
  assert.equal(settings.meetingReportEmails, true);
  assert.equal(settings.offerClientResponseEmails, true);

  const otherTenant = resolveEmailNotificationSettingsFromDefaults({}, 'org_other');
  assert.equal(otherTenant.occupancyExpirationAlerts, false);
  assert.equal(otherTenant.workerDailyBriefing, false);
  assert.equal(otherTenant.managerMorningDigest, false);
  assert.equal(otherTenant.ownerExecutiveDigest, false);
});

test('resolveEmailNotificationSettingsFromDefaults honors explicit overrides and nested briefing settings', () => {
  const resolved = resolveEmailNotificationSettingsFromDefaults(
    {
      emailNotificationSettings: {
        occupancyExpirationAlerts: true,
        meetingReportEmails: false,
      },
      dailyWorkerBriefing: {
        enabled: false,
        notifyChanges: false,
      },
    },
    'org_seepoint_default'
  );

  assert.equal(resolved.occupancyExpirationAlerts, true);
  assert.equal(resolved.workerDailyBriefing, false);
  assert.equal(resolved.workerPlanChanges, false);
  assert.equal(resolved.meetingReportEmails, false);
});

test('every automated notification template maps to its toggle key', () => {
  assert.equal(getManagedNotificationKeyForTemplate('occupancy-expiration-alerts'), 'occupancyExpirationAlerts');
  assert.equal(getManagedNotificationKeyForTemplate('worker-daily-briefing'), 'workerDailyBriefing');
  assert.equal(getManagedNotificationKeyForTemplate('worker-plan-change'), 'workerPlanChanges');
  assert.equal(getManagedNotificationKeyForTemplate('manager-morning-digest'), 'managerMorningDigest');
  assert.equal(getManagedNotificationKeyForTemplate('owner-executive-digest'), 'ownerExecutiveDigest');
  assert.equal(getManagedNotificationKeyForTemplate('offer-client-response'), 'offerClientResponseEmails');
  assert.equal(getManagedNotificationKeyForTemplate('artwork-uploaded'), 'offerClientResponseEmails');
  assert.equal(getManagedNotificationKeyForTemplate('owner-approval-request'), 'checkoutApprovalEmails');
  assert.equal(getManagedNotificationKeyForTemplate('owner-approval-decision'), 'checkoutApprovalEmails');
  assert.equal(getManagedNotificationKeyForTemplate('meeting-report'), 'meetingReportEmails');
  assert.equal(getManagedNotificationKeyForTemplate('salesperson-action-plan'), 'salespersonActionPlanEmails');
  // Direct user-initiated templates remain unmanaged
  assert.equal(getManagedNotificationKeyForTemplate('offer'), null);
  assert.equal(getManagedNotificationKeyForTemplate('password-reset'), null);
  assert.equal(EMAIL_NOTIFICATION_CATEGORIES.length, 9);
});

test('buildSurfaceMapToken and verifySurfaceMapToken sign and validate public map links', () => {
  const token = buildSurfaceMapToken('org_seepoint_default', 'm_a1b2c3d4e5f6');
  assert.ok(token.startsWith('smap.org_seepoint_default.m_a1b2c3d4e5f6.'));

  const verified = verifySurfaceMapToken(token);
  assert.deepEqual(verified, {
    organizationId: 'org_seepoint_default',
    mapId: 'm_a1b2c3d4e5f6',
  });

  // Tampered signature or orgId must fail verification
  assert.equal(verifySurfaceMapToken(`${token}x`), null);
  assert.equal(
    verifySurfaceMapToken(token.replace('org_seepoint_default', 'org_evil')),
    null
  );
  assert.equal(verifySurfaceMapToken('invalid-token'), null);
});
