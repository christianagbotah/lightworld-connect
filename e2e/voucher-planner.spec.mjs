import {test,expect} from '@playwright/test';
test('voucher planner is non-commercial and rejects invalid inputs',async({page})=>{
 await page.goto('/network-planner');
 const section=page.getByRole('region',{name:'Wi-Fi voucher batch planner'});
 await expect(section).toBeVisible();
 await expect(section.getByText('₵250.00',{exact:true})).toBeVisible();
 await expect(section.getByText('₵31.25',{exact:true})).toBeVisible();
 await expect(section.getByText('₵218.75',{exact:true})).toBeVisible();
 await expect(section.getByRole('status')).toHaveText('Eligible for simulation only');
 await section.getByLabel('Elapsed minutes since simulated issuance').fill('1440');
 await expect(section.getByRole('status')).toHaveText('Expired in simulation');
 await section.getByLabel('Simulated voucher state').selectOption('revoked');
 await expect(section.getByRole('status')).toHaveText('Revoked in simulation');
 await section.getByLabel('Voucher quantity').fill('0');
 await expect(section.getByText('Enter valid whole numbers within the indicated ranges.')).toBeVisible();
 await expect(section.getByText('₵250.00',{exact:true})).toHaveCount(0);
 await expect(section.getByRole('status')).toHaveText('Enter valid batch and elapsed time assumptions.');
 await expect(section.getByText('Development-only estimate.',{exact:false})).toBeVisible();
});
