import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { toPlainRscValue } from '../client-service';

describe('toPlainRscValue (RSC Flight Serialization Safety)', () => {
  it('converts nested Prisma.Decimal, Date, and BigInt instances into plain RSC-safe primitives', () => {
    const sample = {
      id: 'client-1',
      createdAt: new Date('2026-04-20T10:00:00.000Z'),
      crmOrders: [
        {
          id: 'ord-1',
          orderNumber: 'ZAK-HIST-0006',
          totalPrice: new Prisma.Decimal('0.00'),
          navigationOrder: {
            id: 'nav-1',
            points: [
              {
                id: 'pt-1',
                label: 'P2 - Slovenská - 500m vlevo',
                quantity: new Prisma.Decimal(1),
                unitPrice: new Prisma.Decimal('1450.50'),
                subtotal: new Prisma.Decimal('1450.50'),
                distanceValue: null,
              },
            ],
          },
        },
      ],
      byteCount: BigInt(4096),
    };

    const plain = toPlainRscValue(sample);

    assert.equal(typeof plain.createdAt, 'string');
    assert.equal(plain.createdAt, '2026-04-20T10:00:00.000Z');
    assert.equal(typeof plain.crmOrders[0].totalPrice, 'number');
    assert.equal(plain.crmOrders[0].totalPrice, 0);
    assert.equal(typeof plain.crmOrders[0].navigationOrder.points[0].quantity, 'number');
    assert.equal(plain.crmOrders[0].navigationOrder.points[0].quantity, 1);
    assert.equal(plain.crmOrders[0].navigationOrder.points[0].unitPrice, 1450.5);
    assert.equal(plain.crmOrders[0].navigationOrder.points[0].distanceValue, null);
    assert.equal(typeof plain.byteCount, 'number');
    assert.equal(plain.byteCount, 4096);
    assert.equal(Object.getPrototypeOf(plain), Object.prototype);
    assert.equal(
      Object.getPrototypeOf(plain.crmOrders[0].navigationOrder.points[0]),
      Object.prototype
    );
  });
});
