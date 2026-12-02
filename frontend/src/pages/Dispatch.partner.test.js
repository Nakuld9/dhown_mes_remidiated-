// Phase 1 — customer partner selector helpers (pure-logic, DOM-free).
import { usesPartnerSelector, applyPartnerSelection, PARTNERS_ENDPOINT } from './Dispatch';

const partners = [
  { partner_id: 5, company_name: 'ACME MILLS LTD', partner_code: 'CUST-5' },
  { partner_id: 9, company_name: 'BETA TEX' },
];

describe('Dispatch customer partner selector', () => {
  test('selector is used only for commercial FG/GREIGE dispatches (JOBWORK/YARN unchanged)', () => {
    expect(usesPartnerSelector('FG')).toBe(true);
    expect(usesPartnerSelector('GREIGE')).toBe(true);
    expect(usesPartnerSelector('JOBWORK')).toBe(false);
    expect(usesPartnerSelector('YARN')).toBe(false);
  });

  test('valid partner → partner_id stored and customer_name mirrored from company_name', () => {
    const f = applyPartnerSelection(partners, 5, { customer_name: '', partner_id: '', notes: 'keep' });
    expect(f.partner_id).toBe(5);
    expect(f.customer_name).toBe('ACME MILLS LTD');
    expect(f.notes).toBe('keep'); // other fields untouched
  });

  test('cleared selection → partner_id and customer_name both cleared', () => {
    const f = applyPartnerSelection(partners, '', { customer_name: 'ACME MILLS LTD', partner_id: 5 });
    expect(f.partner_id).toBe('');
    expect(f.customer_name).toBe('');
  });

  test('unknown / stale partner id → cleared (never fabricates an identity)', () => {
    const f = applyPartnerSelection(partners, 999, { customer_name: 'x', partner_id: 1 });
    expect(f.partner_id).toBe('');
    expect(f.customer_name).toBe('');
  });

  test('endpoint requests ACTIVE CUSTOMER partners only', () => {
    expect(PARTNERS_ENDPOINT).toContain('/api/erp/partners');
    expect(PARTNERS_ENDPOINT).toContain('active=true');
    expect(PARTNERS_ENDPOINT).toContain('role=CUSTOMER');
  });
});
