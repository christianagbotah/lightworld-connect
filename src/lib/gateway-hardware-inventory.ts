import { withTransaction } from './database';
import { InputError } from './auth-policy';
import { assertCurrentMemberManager, getRoleAtOrganization,
  type ConsolePrincipal } from './console-access';
import { validateHardwareInventory } from './gateway-hardware-policy';

export type GatewayHardwareInventory={
  model:string;serialNumber:string;baseMac:string;
  version:number;reportedAt:string;
  reportedOnly:true;identityVerified:false;gatewayPaired:false;
  credentialsIssued:false;networkActivated:false;
};
type HardwareRow={model:string;serial_number:string;base_mac:string;version:number;updated_at:Date};

export function renderHardwareInventory(row:HardwareRow):GatewayHardwareInventory {
  return {model:row.model,serialNumber:row.serial_number,
    baseMac:row.base_mac,version:row.version,reportedAt:row.updated_at.toISOString(),
    reportedOnly:true,identityVerified:false,gatewayPaired:false,
    credentialsIssued:false,networkActivated:false};
}

export async function recordGatewayHardwareInventory(
  principal:ConsolePrincipal,organizationId:string,siteId:string,
  gatewayId:string,payload:Record<string,unknown>,
):Promise<{hardware:GatewayHardwareInventory;unchanged:boolean;
  reportedOnly:true;identityVerified:false;gatewayPaired:false;
  credentialsIssued:false;networkActivated:false}>{
  const role=getRoleAtOrganization(principal,organizationId);
  if(role!=='platform_admin' && role!=='partner_admin'){
    throw new InputError('Only authorized organization administrators may record claimed hardware labels.',403);
  }
  const input=validateHardwareInventory(payload);
  try {
    return await withTransaction(async db=>{
      const org=await db.query<{status:string}>(
        "SELECT status FROM organizations WHERE id=$1 AND kind IN ('partner','enterprise') FOR UPDATE",
        [organizationId]);
      if(!org.rowCount)throw new InputError('Organization not found.',404);
      if(org.rows[0].status==='suspended'){
        throw new InputError('Suspended organizations cannot record hardware identities.',403);
      }
      await assertCurrentMemberManager(db,principal,organizationId);
      const site=await db.query<{approval_status:string}>(
        'SELECT approval_status FROM sites WHERE id=$1 AND partner_organization_id=$2 FOR UPDATE',
        [siteId,organizationId]);
      if(!site.rowCount)throw new InputError('Site not found for this organization.',404);
      if(site.rows[0].approval_status==='suspended'){
        throw new InputError('Suspended sites cannot record hardware identities.',403);
      }
      const gw=await db.query(
        "SELECT id FROM gateways WHERE id=$1 AND site_id=$2 AND status='proposed' FOR UPDATE",
        [gatewayId,siteId]);
      if(!gw.rowCount)throw new InputError('Proposed gateway not found at this site.',404);
      const prev=await db.query<HardwareRow>(
        'SELECT model,serial_number,base_mac,version,updated_at FROM gateway_hardware_inventory WHERE gateway_id=$1 FOR UPDATE',
        [gatewayId]);
      const previous=prev.rows[0];
      if((previous?.version??0)!==input.expectedVersion){
        throw new InputError('Hardware record changed. Refresh the page and retry.',409);
      }
      const flags={reportedOnly:true as const,identityVerified:false as const,
        gatewayPaired:false as const,credentialsIssued:false as const,
        networkActivated:false as const};
      if(previous && previous.model===input.model && previous.serial_number===input.serialNumber
        && previous.base_mac===input.baseMac) {
        return {hardware:renderHardwareInventory(previous),unchanged:true,...flags};
      }
      // Primary key on gateway_id and global unique serial/MAC prevent
      // two proposed gateways (even across partners) claiming one device.
      const inserted=await db.query<HardwareRow>(`
        INSERT INTO gateway_hardware_inventory
          (gateway_id,site_id,organization_id,model,serial_number,base_mac,version,reported_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT(gateway_id) DO UPDATE SET
          model=EXCLUDED.model,serial_number=EXCLUDED.serial_number,
          base_mac=EXCLUDED.base_mac,version=EXCLUDED.version,
          reported_by=EXCLUDED.reported_by,updated_at=now()
        RETURNING model,serial_number,base_mac,version,updated_at`,
        [gatewayId,siteId,organizationId,input.model,input.serialNumber,
          input.baseMac,(previous?.version??0)+1,principal.customerId]);
      await db.query(`INSERT INTO gateway_hardware_inventory_events
        (gateway_id,site_id,organization_id,actor_id,model,serial_number,base_mac,
         version,source,note)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [gatewayId,siteId,organizationId,principal.customerId,input.model,
          input.serialNumber,input.baseMac,inserted.rows[0].version,input.source,input.note]);
      await db.query(`INSERT INTO audit_events
        (actor_id,organization_id,action,entity_type,entity_id,metadata)
        VALUES($1,$2,'console.gateway.hardware_label','gateway',$3,$4::jsonb)`,
        [principal.customerId,organizationId,gatewayId,
          JSON.stringify({siteId,source:input.source,version:inserted.rows[0].version,
            identityVerified:false,gatewayPaired:false})]);
      return {hardware:renderHardwareInventory(inserted.rows[0]),unchanged:false,...flags};
    });
  } catch(error){
    if(typeof error==='object' && error!==null && 'code' in error && error.code==='23505'){
      throw new InputError('This serial number or MAC address is already assigned to another proposed gateway.',409);
    }
    throw error;
  }
}
