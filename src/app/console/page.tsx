'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import VoucherDraftsPanel from './voucher-drafts-panel';
import VoucherAgentsPanel from './voucher-agents-panel';
import { summarizeSiteSurvey, surveyKeys } from '../../lib/site-survey-summary';
import {
  ArrowLeft, ArrowRight, Building2, CheckCircle2, CircleAlert, ClipboardList,
  KeyRound, Loader2, LockKeyhole, Plus, RadioTower, RefreshCcw,
  ShieldCheck, Signal, Users, Wifi,
} from 'lucide-react';
import './console.css';

type TriageAction = 'investigating' | 'escalated' | 'on_hold';
type TriageReason = 'CI_STALE_LEASE' | 'CI_MOCK_OUTCOME' | 'CI_UNCONFIRMED' | 'CI_OPERATOR_FOLLOWUP';

type ProvisioningDiagnostics = {
  testOnly: true; readOnly: true; commercialActivationEnabled: false; limit: number;
  summary: {
    total: number; pending: number; leased: number; expiredLeases: number;
    deadLetter: number; processed: number; ambiguous: number;
  };
  records: {
    outboxId: string; operationId: string;
    outboxState: 'pending' | 'leased' | 'processed' | 'dead_letter';
    operationState: 'queued' | 'processing' | 'succeeded' | 'failed' | 'ambiguous';
    deliveryAttempts: number; createdAt: string; availableAt: string;
    leaseExpiresAt: string | null; reasonCode: string | null;
    simulationResult: 'not_sent' | 'mock_ack' | 'mock_nak' | 'unknown' | null;
    resolvedAt: string | null;
    triageAction: TriageAction | null; triageReason: string | null;
    triageVersion: number; triageRecordedAt: string | null;
    attention: 'pending' | 'leased' | 'stale_lease' | 'manual_review' | 'processed';
  }[];
};

type PartnerRole = 'partner_admin' | 'partner_viewer';
type Principal = {
  customerId: string; email: string; displayName: string; platformAdmin: boolean;
  recentlyAuthenticated: boolean;
  memberships: { organizationId: string; organizationName: string; role: PartnerRole }[];
};
type Organization = {
  id: string; name: string; kind: 'partner' | 'enterprise';
  status: 'pending' | 'active' | 'suspended';
  contactEmail: string | null; websiteUrl: string | null; supportPhone: string | null;
  addressText: string | null; role: 'platform_admin' | PartnerRole; createdAt: string;
};
type Member = { customerId: string; email: string; displayName: string; role: PartnerRole; status: string };
type GatewayCheckKey = 'physical_installation'|'power_backup'|'guest_isolation'|'radius_lab'|'traffic_lab';
type GatewayFieldCheck = {
  id: string; gatewayId: string; checkKey: GatewayCheckKey;
  reportedStatus: 'not_tested'|'reported_pass'|'reported_fail';
  note: string; version: number; reportedAt: string;
};
const gatewayCheckLabels: Record<GatewayCheckKey,string> = {
  physical_installation:'Physical installation',
  power_backup:'Power and backup',
  guest_isolation:'Guest network isolation',
  radius_lab:'RADIUS laboratory connectivity',
  traffic_lab:'Traffic-counter laboratory test',
};
type GatewayChecklistReview = {
  id:string;decision:'accepted'|'rejected';note:string;version:number;
  reviewedAt:string;current:boolean;documentationOnly:true;
  hardwareVerified:false;gatewayPaired:false;networkActivated:false;
};
type GatewayHardwareInventory = {
  model:string;serialNumber:string;baseMac:string;version:number;reportedAt:string;
  reportedOnly:true;identityVerified:false;gatewayPaired:false;
  credentialsIssued:false;networkActivated:false;
};
type LabSoftwareKeyProof = {
  verifiedAt:string;keySha256:string;current:boolean;
  labOnly:true;softwareKeyPossessionOnly:true;
  deviceVerified:false;gatewayPaired:false;networkActivated:false;
};
type PilotGateway = {
  id: string; siteId: string; nasId: string; gatewayType: string; publicLabel: string | null;
  status: string; createdAt: string; fieldChecks: GatewayFieldCheck[];
  checklistReview:GatewayChecklistReview|null;
  hardware:GatewayHardwareInventory|null;
  labKeyProof:LabSoftwareKeyProof|null;
};
type PilotReviewState = 'pending' | 'approved' | 'suspended';
type SiteReviewEvent = {
  id: string; priorStatus: PilotReviewState; newStatus: PilotReviewState;
  note: string; version: number; reviewedAt: string;
};
type PilotSite = {
  id: string; organizationId: string; name: string; addressText: string; region: string;
  countryCode: string; latitude: number | null; longitude: number | null;
  approvalStatus: PilotReviewState; createdAt: string; gateways: PilotGateway[];
  reviewedAt: string | null; reviewNote: string | null; reviewVersion: number;
  reviewHistory: SiteReviewEvent[];
  feasibility?: {siteKind:string;proposedBackhaul:string;proposedPower:string;estimatedPeakUsers:number|null};
  surveys?: {id:string;checkKey:string;finding:string;note:string;version:number;reportedAt:string}[];
};
type JsonResult = {
  error?: string; principal?: Principal; organizations?: Organization[];
  organization?: Organization; members?: Member[]; member?: Member;
  sites?: PilotSite[]; site?: PilotSite; gateway?: PilotGateway;
  challengeId?:string;challengeText?:string;expiresAt?:string;
  keySha256?:string;accepted?:boolean;reason?:string;
};

async function getJson(url: string, options?: RequestInit): Promise<JsonResult> {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const payload = await response.json() as JsonResult;
  if (!response.ok) throw new Error(payload.error || 'The request could not be completed.');
  return payload;
}

const initialOrganization = {
  name: '', kind: 'partner' as 'partner' | 'enterprise', contactEmail: '',
  websiteUrl: '', supportPhone: '', addressText: '',
};

export default function OperationsConsole() {
  const [loading, setLoading] = useState(true);
  const [principal, setPrincipal] = useState<Principal | null>(null);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [provisioningDiagnostics, setProvisioningDiagnostics] = useState<ProvisioningDiagnostics | null>(null);
  const [provisioningLoading, setProvisioningLoading] = useState(false);
  const [provisioningError, setProvisioningError] = useState('');
  const [triageTarget, setTriageTarget] = useState<string | null>(null);
  const [triageAction, setTriageAction] = useState<TriageAction>('investigating');
  const [triageReason, setTriageReason] = useState<TriageReason>('CI_OPERATOR_FOLLOWUP');
  const [triageRequestId, setTriageRequestId] = useState('');
  const [triageBusy, setTriageBusy] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [pilotSites, setPilotSites] = useState<PilotSite[]>([]);
  const [loadingPilotSites, setLoadingPilotSites] = useState(false);
  const [savingSite, setSavingSite] = useState(false);
  const [savingGateway, setSavingGateway] = useState(false);
  const [fieldTarget, setFieldTarget] = useState<{site:PilotSite;gateway:PilotGateway}|null>(null);
  const [fieldKey, setFieldKey] = useState<GatewayCheckKey>('physical_installation');
  const [fieldStatus, setFieldStatus] = useState<'not_tested'|'reported_pass'|'reported_fail'>('not_tested');
  const [fieldNote, setFieldNote] = useState('');
  const [savingField, setSavingField] = useState(false);
  const [checklistTarget,setChecklistTarget] = useState<{site:PilotSite;gateway:PilotGateway}|null>(null);
  const [checklistDecision,setChecklistDecision] = useState<'accepted'|'rejected'>('rejected');
  const [checklistNote,setChecklistNote] = useState('');
  const [savingChecklist,setSavingChecklist] = useState(false);
  const [hardwareTarget,setHardwareTarget] = useState<{site:PilotSite;gateway:PilotGateway}|null>(null);
  const [hardwareForm,setHardwareForm] = useState({
    model:'',serialNumber:'',baseMac:'',source:'device_label' as 'device_label'|'routerboard_screen',note:'',
  });
  const [savingHardware,setSavingHardware] = useState(false);
  const [labTarget,setLabTarget] = useState<{site:PilotSite;gateway:PilotGateway}|null>(null);
  const [labAction,setLabAction] = useState<'issue'|'respond'>('respond');
  const [labPublicKey,setLabPublicKey] = useState('');
  const [labChallengeId,setLabChallengeId] = useState('');
  const [labChallengeText,setLabChallengeText] = useState('');
  const [labSignature,setLabSignature] = useState('');
  const [labExpiresAt,setLabExpiresAt] = useState('');
  const [savingLab,setSavingLab] = useState(false);
  const [reviewSite, setReviewSite] = useState<PilotSite | null>(null);
  const [reviewDecision, setReviewDecision] = useState<PilotReviewState>('approved');
  const [reviewNote, setReviewNote] = useState('');
  const [savingReview, setSavingReview] = useState(false);
  const [surveyTarget,setSurveyTarget]=useState<{siteId:string;organizationId:string;checkKey:string;finding:string;note:string;version:number}|null>(null);
  const [savingSurvey,setSavingSurvey]=useState(false);

  const [siteForm, setSiteForm] = useState({
    name: '', addressText: '', region: '', countryCode: 'GH', latitude: '', longitude: '',
    siteKind:'unspecified',proposedBackhaul:'unknown',proposedPower:'unknown',estimatedPeakUsers:'',
  });
  const [gatewayForm, setGatewayForm] = useState({ siteId: '', nasId: '', publicLabel: '' });
  const [organizationForm, setOrganizationForm] = useState(initialOrganization);
  const [memberForm, setMemberForm] = useState<{ email: string; role: PartnerRole }>({
    email: '', role: 'partner_viewer',
  });
  const [creatingOrganization, setCreatingOrganization] = useState(false);
  const [creatingMember, setCreatingMember] = useState(false);
  const [revokingMemberId, setRevokingMemberId] = useState<string | null>(null);
  const [memberPendingRevocation, setMemberPendingRevocation] = useState<Member | null>(null);
  const [view, setView] = useState<'overview' | 'create'>('overview');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refreshProvisioningDiagnostics = useCallback(async () => {
    setProvisioningLoading(true);
    setProvisioningError('');
    try {
      const response = await fetch('/api/console/provisioning-diagnostics', {
        cache: 'no-store',
      });
      const data = await response.json() as ProvisioningDiagnostics & { error?: string };
      if (!response.ok) throw new Error(data.error || 'Sandbox diagnostics could not load.');
      if (!data.testOnly || !data.readOnly || data.commercialActivationEnabled !== false) {
        throw new Error('Unexpected provisioning diagnostics response.');
      }
      setProvisioningDiagnostics(data);
    } catch (cause) {
      setProvisioningDiagnostics(null);
      setProvisioningError(cause instanceof Error ? cause.message : 'Sandbox diagnostics could not load.');
    } finally {
      setProvisioningLoading(false);
    }
  }, []);

  function beginSandboxReview(record: ProvisioningDiagnostics['records'][number]) {
    setTriageTarget(record.outboxId);
    setTriageAction('investigating');
    setTriageReason(record.attention === 'stale_lease' ? 'CI_STALE_LEASE'
      : record.simulationResult ? 'CI_MOCK_OUTCOME' : 'CI_OPERATOR_FOLLOWUP');
    setTriageRequestId(window.crypto.randomUUID());
    setError('');
  }

  async function submitSandboxReview(
    event: FormEvent<HTMLFormElement>,
    record: ProvisioningDiagnostics['records'][number],
  ) {
    event.preventDefault();
    if (!principal?.platformAdmin || !principal.recentlyAuthenticated ||
        triageTarget !== record.outboxId || !triageRequestId) return;
    if (!window.confirm('Record this sandbox-only review? This will NOT contact a supplier, retry or activate service.')) return;
    setTriageBusy(true);
    setError('');
    try {
      const response = await fetch(
        '/api/console/provisioning-diagnostics/' + encodeURIComponent(record.outboxId) + '/reviews',
        {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: triageAction, reasonCode: triageReason,
            requestId: triageRequestId, expectedVersion: record.triageVersion,
          }),
        },
      );
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || 'Could not record the sandbox review.');
      await refreshProvisioningDiagnostics();
      setTriageTarget(null);
      setTriageRequestId('');
      setNotice('Sandbox review recorded. No provider was contacted and no retry was scheduled.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to record the sandbox review.');
    } finally {
      setTriageBusy(false);
    }
  }

  const refreshOrganizations = useCallback(async () => {
    const data = await getJson('/api/console/organizations');
    const next = data.organizations ?? [];
    setOrganizations(next);
    setSelectedId((current) => next.some((item) => item.id === current) ? current : next[0]?.id ?? '');
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const data = await getJson('/api/console/self');
        if (!active || !data.principal) return;
        setPrincipal(data.principal);
        await refreshOrganizations();
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to access console.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [refreshOrganizations]);

  useEffect(() => {
    if (principal?.platformAdmin) {
      void refreshProvisioningDiagnostics();
    } else {
      setProvisioningDiagnostics(null);
      setProvisioningError('');
    }
  }, [principal?.platformAdmin, refreshProvisioningDiagnostics]);

  const selected = organizations.find((organization) => organization.id === selectedId) ?? null;
  const canViewMembers = selected?.role === 'platform_admin' || selected?.role === 'partner_admin';
  const canManagePilotSites = canViewMembers && selected?.status !== 'suspended';

  const refreshPilotSites = useCallback(async (organizationId: string) => {
    const response = await getJson('/api/console/organizations/' + encodeURIComponent(organizationId) + '/sites');
    setPilotSites(response.sites ?? []);
  }, []);

  useEffect(() => {
    if (!selectedId) { setPilotSites([]); return; }
    let active = true;
    setLoadingPilotSites(true);
    void getJson('/api/console/organizations/' + encodeURIComponent(selectedId) + '/sites')
      .then((response) => { if (active) setPilotSites(response.sites ?? []); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load pilot sites.'); })
      .finally(() => { if (active) setLoadingPilotSites(false); });
    return () => { active = false; };
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId || !canViewMembers) { setMembers([]); return; }
    let active = true;
    setLoadingMembers(true);
    void getJson('/api/console/organizations/' + encodeURIComponent(selectedId) + '/members')
      .then((data) => { if (active) setMembers(data.members ?? []); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load team.'); })
      .finally(() => { if (active) setLoadingMembers(false); });
    return () => { active = false; };
  }, [selectedId, canViewMembers]);

  async function createOrganization(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreatingOrganization(true);
    setError('');
    setNotice('');
    try {
      const result = await getJson('/api/console/organizations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(organizationForm),
      });
      await refreshOrganizations();
      if (result.organization) setSelectedId(result.organization.id);
      setOrganizationForm(initialOrganization);
      setView('overview');
      setNotice('Organization registered as pending. No network or commercial access was activated.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create organization.');
    } finally {
      setCreatingOrganization(false);
    }
  }

  async function assignMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setCreatingMember(true);
    setError('');
    setNotice('');
    try {
      const result = await getJson('/api/console/organizations/' + encodeURIComponent(selected.id) + '/members', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(memberForm),
      });
      if (result.member) {
        setMembers((current) => [result.member!, ...current.filter((item) => item.customerId !== result.member!.customerId)]);
      }
      setMemberForm({ email: '', role: 'partner_viewer' });
      setNotice('Membership updated. Only the selected organization’s access was changed.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to assign team member.');
    } finally {
      setCreatingMember(false);
    }
  }

  async function registerPilotSite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setSavingSite(true);
    setError('');
    setNotice('');
    try {
      const data = {
        ...siteForm,
        estimatedPeakUsers:siteForm.estimatedPeakUsers===''?null:Number(siteForm.estimatedPeakUsers),
        latitude: siteForm.latitude === '' ? null : Number(siteForm.latitude),
        longitude: siteForm.longitude === '' ? null : Number(siteForm.longitude),
      };
      const response = await getJson('/api/console/organizations/' + encodeURIComponent(selected.id) + '/sites', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      });
      await refreshPilotSites(selected.id);
      setSiteForm({ name: '', addressText: '', region: '', countryCode: 'GH', latitude: '', longitude: '', siteKind:'unspecified',proposedBackhaul:'unknown',proposedPower:'unknown',estimatedPeakUsers:'' });
      setNotice((response.site?.name ?? 'Pilot site') + ' registered as pending. No Wi-Fi service was activated.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to register pilot site.');
    } finally { setSavingSite(false); }
  }

  async function submitSiteSurvey(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!surveyTarget||!selected||surveyTarget.organizationId!==selected.id||!canManagePilotSites)return;
    const target=surveyTarget;
    setSavingSurvey(true);setError('');setNotice('');
    try{
      await getJson('/api/console/organizations/'+encodeURIComponent(target.organizationId)+'/sites/'+encodeURIComponent(target.siteId)+'/survey',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({checkKey:target.checkKey,finding:target.finding,note:target.note,expectedVersion:target.version})
      });
      setSurveyTarget(null);await refreshPilotSites(target.organizationId);setNotice('Survey observation recorded. Network access remains disabled.');
    }catch(cause){setError(cause instanceof Error?cause.message:'Unable to save survey.');}
    finally{setSavingSurvey(false);}
  }

  function openSiteReview(site: PilotSite) {
    setReviewSite(site);
    setReviewDecision(site.approvalStatus === 'suspended' ? 'pending'
      : site.approvalStatus === 'pending' ? 'approved' : 'suspended');
    setReviewNote('');
    setError('');
  }
  async function submitSiteReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !reviewSite || !principal?.platformAdmin) return;
    setSavingReview(true);
    setError('');
    setNotice('');
    try {
      await getJson(
        '/api/console/organizations/' + encodeURIComponent(selected.id) +
        '/sites/' + encodeURIComponent(reviewSite.id) + '/review', {
          method:'PATCH', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({
            expectedStatus:reviewSite.approvalStatus,status:reviewDecision,note:reviewNote,
          }),
        },
      );
      await refreshPilotSites(selected.id);
      setReviewSite(null);
      setNotice(reviewSite.name + ': documentation marked ' + reviewDecision +
        '. No gateway or customer Wi-Fi service was activated.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save site review.');
    } finally {
      setSavingReview(false);
    }
  }

  async function registerPilotGateway(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !gatewayForm.siteId) return;
    setSavingGateway(true);
    setError('');
    setNotice('');
    try {
      await getJson(
        '/api/console/organizations/' + encodeURIComponent(selected.id) +
        '/sites/' + encodeURIComponent(gatewayForm.siteId) + '/gateways', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nasId: gatewayForm.nasId, publicLabel: gatewayForm.publicLabel, gatewayType:'mikrotik' }),
        },
      );
      await refreshPilotSites(selected.id);
      setGatewayForm({ siteId: gatewayForm.siteId, nasId: '', publicLabel: '' });
      setNotice('MikroTik gateway recorded as proposed. No RADIUS credentials, VPN or network access was issued.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to propose gateway.');
    } finally { setSavingGateway(false); }
  }

  function openGatewayFieldCheck(site:PilotSite,gateway:PilotGateway){
    setFieldTarget({site,gateway});
    setFieldKey('physical_installation');
    setFieldStatus('not_tested');
    setFieldNote('');
    setError('');
  }
  async function submitGatewayFieldCheck(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!selected||!fieldTarget||!canManagePilotSites)return;
    const previous=fieldTarget.gateway.fieldChecks.find(entry=>entry.checkKey===fieldKey);
    setSavingField(true);
    setError('');
    setNotice('');
    try {
      await getJson(
        '/api/console/organizations/'+encodeURIComponent(selected.id)
        +'/sites/'+encodeURIComponent(fieldTarget.site.id)
        +'/gateways/'+encodeURIComponent(fieldTarget.gateway.id)+'/field-checks',
        {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
          checkKey:fieldKey,reportedStatus:fieldStatus,note:fieldNote,
          expectedVersion:previous?.version??0,
        })},
      );
      await refreshPilotSites(selected.id);
      setFieldTarget(null);
      setNotice('Field observation recorded. This is self-reported, not independently verified. No network credentials or customer access were activated.');
    }catch(cause){
      setError(cause instanceof Error?cause.message:'Unable to save gateway field observation.');
    }finally{setSavingField(false);}
  }

  function openChecklistReview(site:PilotSite,gateway:PilotGateway){
    setChecklistTarget({site,gateway});
    setChecklistDecision('rejected');
    setChecklistNote('');
    setError('');
  }
  async function submitChecklistReview(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!selected||!checklistTarget||!principal?.platformAdmin)return;
    setSavingChecklist(true);
    setError('');
    setNotice('');
    try{
      await getJson(
        '/api/console/organizations/'+encodeURIComponent(selected.id)
        +'/sites/'+encodeURIComponent(checklistTarget.site.id)
        +'/gateways/'+encodeURIComponent(checklistTarget.gateway.id)
        +'/checklist-review',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({
            decision:checklistDecision,note:checklistNote,
            expectedVersion:checklistTarget.gateway.checklistReview?.version??0,
          }),
        },
      );
      await refreshPilotSites(selected.id);
      setChecklistTarget(null);
      setNotice('Gateway field-check documentation review recorded. The router is still unpaired and no customer network service was activated.');
    }catch(cause){
      setError(cause instanceof Error?cause.message:'Unable to review gateway documentation.');
    }finally{setSavingChecklist(false);}
  }

  function openHardwareInventory(site:PilotSite,gateway:PilotGateway){
    setHardwareTarget({site,gateway});
    setHardwareForm({
      model:gateway.hardware?.model??'',
      serialNumber:gateway.hardware?.serialNumber??'',
      baseMac:gateway.hardware?.baseMac??'',
      source:'device_label',note:'',
    });
    setError('');
  }
  async function submitHardwareInventory(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!selected||!hardwareTarget||!canManagePilotSites)return;
    setSavingHardware(true);setError('');setNotice('');
    try {
      await getJson(
        '/api/console/organizations/'+encodeURIComponent(selected.id)
        +'/sites/'+encodeURIComponent(hardwareTarget.site.id)
        +'/gateways/'+encodeURIComponent(hardwareTarget.gateway.id)
        +'/hardware',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({...hardwareForm,
            expectedVersion:hardwareTarget.gateway.hardware?.version??0}),
        });
      await refreshPilotSites(selected.id);
      setHardwareTarget(null);
      setNotice('Reported device labels saved. Ownership and physical hardware identity remain unverified; no gateway was paired.');
    } catch(cause) {
      setError(cause instanceof Error?cause.message:'Unable to save hardware labels.');
    } finally{setSavingHardware(false);}
  }

  function openLabKeyProof(site:PilotSite,gateway:PilotGateway){
    setLabTarget({site,gateway});
    setLabAction(principal?.platformAdmin?'issue':'respond');
    setLabPublicKey('');setLabChallengeId('');setLabChallengeText('');
    setLabSignature('');setLabExpiresAt('');
    setError('');
  }
  async function submitLabKeyProof(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!selected||!labTarget||!canManagePilotSites)return;
    setSavingLab(true);setError('');setNotice('');
    try{
      const endpoint='/api/console/organizations/'+encodeURIComponent(selected.id)
        +'/sites/'+encodeURIComponent(labTarget.site.id)
        +'/gateways/'+encodeURIComponent(labTarget.gateway.id)
        +(labAction==='issue'?'/lab-key-challenge':'/lab-key-proof');
      const payload=labAction==='issue'
        ?{publicKeySpkiBase64:labPublicKey,
          expectedHardwareVersion:labTarget.gateway.hardware?.version??0,
          expectedChecklistVersion:labTarget.gateway.checklistReview?.version??0}
        :{challengeId:labChallengeId,challengeText:labChallengeText,
          signatureBase64:labSignature};
      const response=await getJson(endpoint,{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload),
      });
      if(labAction==='issue'){
        setLabChallengeId(response.challengeId??'');
        setLabChallengeText(response.challengeText??'');
        setLabExpiresAt(response.expiresAt??'');
        setNotice('Short-lived software-key LAB challenge created. Have a different authorized administrator sign with a separate offline key; the router remains unpaired.');
      }else{
        if(!response.accepted)throw new Error('The lab signature was rejected.');
        await refreshPilotSites(selected.id);
        setLabTarget(null);
        setNotice('Ed25519 lab software-key signature verified. Device ownership is NOT verified; no network access was activated.');
      }
    }catch(cause){
      setError(cause instanceof Error?cause.message:'Unable to process lab key proof.');
    }finally{setSavingLab(false);}
  }

  async function revokeMember(member: Member) {
    if (!selected) return;
    setMemberPendingRevocation(null);
    setRevokingMemberId(member.customerId);
    setError('');
    setNotice('');
    try {
      const result = await getJson(
        '/api/console/organizations/' + encodeURIComponent(selected.id)
        + '/members/' + encodeURIComponent(member.customerId),
        { method: 'DELETE' },
      );
      setMembers((current) => current.map((item) => item.customerId === member.customerId
        ? { ...item, status: result.member?.status ?? 'suspended' } : item));
      setNotice('Organization access revoked. The customer’s other account functions remain unchanged.');
      // Re-check the current list, particularly after a self-role change.
      await refreshOrganizations();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to revoke member access.');
    } finally {
      setRevokingMemberId(null);
    }
  }

  return (
    <div className="console-shell">
      <aside className="console-sidebar" aria-label="Operations navigation">
        <Link href="/" className="console-brand"><span className="brand-mark"><Signal size={22}/></span>
          <span>Lightworld <strong>Connect</strong></span></Link>
        <p className="console-sidebar-kicker">Secure operations</p>
        <div className="console-menu">
          <button type="button" className={view === 'overview' ? 'active' : ''} onClick={() => setView('overview')}>
            <Building2 size={17}/> Organizations
          </button>
          {principal?.platformAdmin && (
            <button type="button" className={view === 'create' ? 'active' : ''} onClick={() => setView('create')}>
              <Plus size={17}/> Register partner
            </button>
          )}
          <Link href="/admin"><ClipboardList size={17}/> Public demo dashboard</Link>
          <Link href="/account"><ShieldCheck size={17}/> My customer account</Link>
          <Link href="/"><ArrowLeft size={17}/> Storefront</Link>
        </div>
        <div className="console-sidebar-bottom">
          <span className="console-lock"><LockKeyhole size={14}/> Restricted development portal</span>
          <small>No payment capture, activated network, telecom credentials or customer data-plane access.</small>
        </div>
      </aside>
      <main className="console-main">
        <header className="console-topbar">
          <div><span className="console-overline">Lightworld Technologies Ltd.</span>
            <h1>Operations console</h1><p>Secure partner onboarding and role-based team management.</p></div>
          <span className="console-dev-chip">Development · Not live</span>
        </header>
        {loading ? (
          <div className="console-state" role="status"><Loader2 className="animate-spin" size={27}/> Checking your access…</div>
        ) : !principal ? (
          <div className="console-state">
            <CircleAlert size={29}/><h2>Operations access restricted</h2>
            <p>{error || 'An authorized, email-verified platform or partner role is required.'}</p>
            <Link className="console-action" href="/account">Sign in to your account <ArrowRight size={16}/></Link>
          </div>
        ) : (
          <>
            <div className="console-identity">
              <div className="console-avatar"><Users size={19}/></div>
              <div><strong>{principal.displayName}</strong><small>{principal.email}</small></div>
              <span className="console-role">{principal.platformAdmin ? 'Platform administrator' : 'Partner team member'}</span>
            </div>
            {error && <div className="console-message error" role="alert"><CircleAlert size={17}/>{error}
              <button type="button" onClick={() => setError('')} aria-label="Dismiss error">×</button></div>}
            {notice && <div className="console-message success" role="status"><CheckCircle2 size={17}/>{notice}
              <button type="button" onClick={() => setNotice('')} aria-label="Dismiss notice">×</button></div>}
            {!principal.recentlyAuthenticated && (
              <div className="console-message"><KeyRound size={17}/> Your sign-in is older than 30 minutes.
                Sign in again before making administrative changes.</div>
            )}
            <div className="console-stats" aria-label="Operations status">
              <div><small>Visible organizations</small><strong>{organizations.length}</strong><span>Scoped to your assigned role</span></div>
              <div><small>Commercial approval</small><strong>0</strong><span>No live partner agreements</span></div>
              <div><small>Wi-Fi connections</small><strong>0</strong><span>No connected RADIUS systems</span></div>
              <div><small>eSIM activations</small><strong>0</strong><span>No contracted provider connected</span></div>
            </div>
            {principal.platformAdmin && (
              <section className="console-panel console-provisioning-panel" aria-labelledby="sandbox-provision-title">
                <div className="console-panel-title">
                  <div>
                    <span className="console-overline">Internal sandbox · read only</span>
                    <h2 id="sandbox-provision-title">eSIM provisioning diagnostics</h2>
                    <p>View queued, unresolved and simulated provision outcomes. This panel cannot retry, contact suppliers, collect payments or activate an eSIM.</p>
                  </div>
                  <button type="button" className="console-small-button"
                    disabled={provisioningLoading}
                    onClick={() => { void refreshProvisioningDiagnostics(); }}>
                    <RefreshCcw size={14}/> {provisioningLoading ? 'Refreshing…' : 'Refresh'}
                  </button>
                </div>
                {provisioningError && (
                  <p className="console-provisioning-error" role="status">
                    <CircleAlert size={16}/> {provisioningError}
                  </p>
                )}
                {provisioningDiagnostics ? (
                  <>
                    <div className="console-provisioning-metrics" aria-label="Sandbox queue overview">
                      <div><small>Total requests</small><strong>{provisioningDiagnostics.summary.total.toLocaleString('en-GH')}</strong></div>
                      <div><small>Pending</small><strong>{provisioningDiagnostics.summary.pending.toLocaleString('en-GH')}</strong></div>
                      <div><small>Active leases</small><strong>{provisioningDiagnostics.summary.leased.toLocaleString('en-GH')}</strong></div>
                      <div className="attention"><small>Expired leases</small><strong>{provisioningDiagnostics.summary.expiredLeases.toLocaleString('en-GH')}</strong></div>
                      <div className="attention"><small>Dead letters</small><strong>{provisioningDiagnostics.summary.deadLetter.toLocaleString('en-GH')}</strong></div>
                      <div className="attention"><small>Ambiguous</small><strong>{provisioningDiagnostics.summary.ambiguous.toLocaleString('en-GH')}</strong></div>
                    </div>
                    <p className="console-pilot-note">This view includes the latest {provisioningDiagnostics.limit} queue items at most. An expired lease is never automatically retried. No simulated acknowledgement constitutes a real activation.</p>
                    {provisioningDiagnostics.records.length > 0 ? (
                      <div className="console-provisioning-list" role="list">
                        {provisioningDiagnostics.records.map((record) => (
                          <div className="console-provisioning-row" role="listitem" key={record.outboxId}>
                            <div>
                              <strong>Queue #{record.outboxId.slice(0, 8).toUpperCase()}</strong>
                              <small>Recorded {new Date(record.createdAt).toLocaleString('en-GH', {
                                year: 'numeric', month: 'short', day: '2-digit',
                                hour: '2-digit', minute: '2-digit',
                              })}</small>
                              <small>Attempts: {record.deliveryAttempts} · Operation: {record.operationState.replaceAll('_', ' ')}</small>
                              {record.reasonCode && <small>Diagnostic: {record.reasonCode.replaceAll('_', ' ')}</small>}
                              {record.triageAction && <small>Latest review #{record.triageVersion}: {record.triageAction.replaceAll('_', ' ')} · {record.triageReason?.replaceAll('_', ' ')}</small>}
                            </div>
                            <div className="console-provisioning-actions">
                              <span className={'console-provisioning-status ' + (
                                ['manual_review','stale_lease'].includes(record.attention) ? 'attention' : ''
                              )}>{record.attention.replaceAll('_', ' ')}</span>
                              {['manual_review', 'stale_lease'].includes(record.attention) && (
                                <button className="console-small-button" type="button"
                                  disabled={triageBusy || !principal.recentlyAuthenticated}
                                  onClick={() => {
                                    if (triageTarget === record.outboxId) setTriageTarget(null);
                                    else beginSandboxReview(record);
                                  }}>
                                  {triageTarget === record.outboxId ? 'Cancel review' : 'Record review'}
                                </button>
                              )}
                            </div>
                            {triageTarget === record.outboxId && ['manual_review', 'stale_lease'].includes(record.attention) && (
                              <form className="console-provisioning-review-form"
                                onSubmit={(event) => { void submitSandboxReview(event,record); }}>
                                <label>Review action
                                  <select value={triageAction}
                                    onChange={(event) => setTriageAction(event.target.value as TriageAction)}>
                                    <option value="investigating">Investigating</option>
                                    <option value="escalated">Escalated for manual reconciliation</option>
                                    <option value="on_hold">On hold — no retry</option>
                                  </select>
                                </label>
                                <label>Reason
                                  <select value={triageReason}
                                    onChange={(event) => setTriageReason(event.target.value as TriageReason)}>
                                    <option value="CI_STALE_LEASE">CI expired lease</option>
                                    <option value="CI_MOCK_OUTCOME">Simulated outcome</option>
                                    <option value="CI_UNCONFIRMED">Unconfirmed outcome</option>
                                    <option value="CI_OPERATOR_FOLLOWUP">Manual follow-up needed</option>
                                  </select>
                                </label>
                                <small>Structured, append-only note. No free text, customer details, provider action or automatic retries.</small>
                                <button className="console-action" type="submit"
                                  disabled={triageBusy || !principal.recentlyAuthenticated}>
                                  {triageBusy ? 'Recording…' : 'Record review only'}
                                </button>
                              </form>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="console-empty">No sandbox eSIM provisioning requests have been recorded.</p>
                    )}
                  </>
                ) : !provisioningError ? (
                  <p className="console-empty" role="status">
                    {provisioningLoading ? 'Loading read-only sandbox queue status…' : 'No diagnostic data is available.'}
                  </p>
                ) : null}
              </section>
            )}
            {view === 'create' && principal.platformAdmin ? (
              <section className="console-panel">
                <div className="console-panel-title"><div><h2>Register an organization</h2><p>All organizations begin in pending review; creating one grants no operational privileges.</p></div>
                  <button className="console-small-button" onClick={() => setView('overview')}>Back to list</button></div>
                <form className="console-form" onSubmit={createOrganization}>
                  <label>Organization name<input required minLength={3} maxLength={120} value={organizationForm.name}
                    onChange={event => setOrganizationForm((old) => ({ ...old, name: event.target.value }))} placeholder="Legal or trading name"/></label>
                  <label>Organization type<select value={organizationForm.kind}
                    onChange={event => setOrganizationForm((old) => ({ ...old, kind: event.target.value as 'partner' | 'enterprise' }))}>
                    <option value="partner">Wi-Fi or business partner</option><option value="enterprise">Enterprise client</option>
                  </select></label>
                  <label>Contact email<input required type="email" maxLength={254} value={organizationForm.contactEmail}
                    onChange={event => setOrganizationForm((old) => ({ ...old, contactEmail: event.target.value }))} placeholder="contact@example.com"/></label>
                  <label>HTTPS website (optional)<input type="url" maxLength={255} value={organizationForm.websiteUrl}
                    onChange={event => setOrganizationForm((old) => ({ ...old, websiteUrl: event.target.value }))} placeholder="https://example.com"/></label>
                  <label>Support telephone (optional)<input type="tel" maxLength={35} value={organizationForm.supportPhone}
                    onChange={event => setOrganizationForm((old) => ({ ...old, supportPhone: event.target.value }))} placeholder="+233 ..."/></label>
                  <label>Office or operating address (optional)<textarea maxLength={500} rows={3} value={organizationForm.addressText}
                    onChange={event => setOrganizationForm((old) => ({ ...old, addressText: event.target.value }))} placeholder="Address and locality"/></label>
                  <div className="console-full"><button className="console-action" disabled={creatingOrganization || !principal.recentlyAuthenticated}>
                    {creatingOrganization && <Loader2 size={16} className="animate-spin"/>} Register as pending <ArrowRight size={16}/></button></div>
                </form>
              </section>
            ) : (
              <div className="console-workspace">
                <section className="console-panel">
                  <div className="console-panel-title"><div><h2>Organizations</h2>
                    <p>Only organizations you are authorized to access are displayed.</p></div>
                    <button className="console-small-button" onClick={() => {
                      setError('');
                      void refreshOrganizations().catch(() => setError('Unable to refresh organizations.'));
                    }}><RefreshCcw size={14}/> Refresh</button></div>
                  <div className="console-org-list">
                    {organizations.length === 0 && <p className="console-empty">No organizations are assigned. A platform administrator must complete access setup.</p>}
                    {organizations.map((org) => (
                      <button key={org.id} type="button" className={'console-org-card' + (selectedId === org.id ? ' selected' : '')}
                        aria-pressed={selectedId === org.id} onClick={() => { setSelectedId(org.id); setNotice(''); setError(''); }}>
                        <div className="console-org-icon"><Building2 size={18}/></div>
                        <div className="console-org-info"><strong>{org.name}</strong>
                          <small>{org.kind === 'partner' ? 'Partner' : 'Enterprise'} · {org.role.replace('_', ' ')}</small></div>
                        <span className={'console-state-pill ' + org.status}>{org.status}</span>
                      </button>
                    ))}
                  </div>
                </section>
                <section className="console-panel">
                  {!selected ? (
                    <div className="console-empty-detail"><RadioTower size={25}/><h2>No organization selected</h2>
                      <p>Register a pending partner or ask a platform administrator to grant scoped access.</p></div>
                  ) : (
                    <>
                      <div className="console-panel-title"><div><span className="console-overline">Organization details</span>
                        <h2>{selected.name}</h2><p>Organization status: {selected.status}. This is not a live network account.</p></div>
                        <span className="console-state-pill">{selected.kind}</span></div>
                      <dl className="console-details">
                        <div><dt>Contact email</dt><dd>{selected.contactEmail || 'Not supplied'}</dd></div>
                        <div><dt>Support phone</dt><dd>{selected.supportPhone || 'Not supplied'}</dd></div>
                        <div><dt>Website</dt><dd>{selected.websiteUrl
                          ? <a href={selected.websiteUrl} target="_blank" rel="noopener noreferrer">{selected.websiteUrl}</a> : 'Not supplied'}</dd></div>
                        <div><dt>Address</dt><dd>{selected.addressText || 'Not supplied'}</dd></div>
                      </dl>
                      <div className="console-section-divider"/>
                      {selected.status!=='suspended' && <VoucherDraftsPanel key={selected.id+':'+(principal?.customerId??'')} actorId={principal?.customerId??''} organizationId={selected.id} canCreate={Boolean(canManagePilotSites&&principal?.recentlyAuthenticated)}/>}
                      {selected.status!=='suspended' && <VoucherAgentsPanel key={selected.id+'-agents'} organizationId={selected.id} canManage={Boolean(canManagePilotSites&&principal?.recentlyAuthenticated)}/>}
                      <h3 className="console-section-heading"><RadioTower size={17}/> Pilot sites and gateways</h3>
                      <p className="console-pilot-note">
                        Prepare proposed Wi-Fi locations and MikroTik devices for review.
                        This is inventory only: no router is connected and no customer network access is enabled.
                      </p>
                      {loadingPilotSites ? (
                        <p className="console-empty"><Loader2 size={15} className="animate-spin"/> Loading locations…</p>
                      ) : (
                        <div className="console-pilot-list">
                          {pilotSites.length === 0 && <p className="console-empty">
                            No pilot locations recorded for this organization.</p>}
                          {pilotSites.map((site) => (
                            <article className="console-pilot-site" key={site.id}>
                              <div className="console-pilot-site-header">
                                <div><strong>{site.name}</strong>
                                  <small>{site.addressText} · {site.region}, {site.countryCode}</small>
                                </div>
                                <span className={'console-state-pill ' + site.approvalStatus}>{site.approvalStatus}</span>
                              </div>
                              {site.latitude !== null && site.longitude !== null && (
                                <small>Coordinates: {site.latitude.toFixed(6)}, {site.longitude.toFixed(6)}</small>
                              )}
                              {site.feasibility && <div className="console-site-review-note">
                                <strong>Proposed feasibility · unverified</strong>
                                <span>{site.feasibility.siteKind.replaceAll('_',' ')} · Backhaul: {site.feasibility.proposedBackhaul.replaceAll('_',' ')} · Power: {site.feasibility.proposedPower.replaceAll('_',' ')}</span>
                                <span>Estimated peak users: {site.feasibility.estimatedPeakUsers ?? 'Not assessed'}</span>
                              </div>}
                              <details className="console-site-review-history">
                                <summary>Site survey · {summarizeSiteSurvey(site.surveys).state}</summary>
                                <div className="console-site-review-note">
                                  <strong>{summarizeSiteSurvey(site.surveys).suitable.length}/6 reported suitable · {summarizeSiteSurvey(site.surveys).blocked.length} blocked · {summarizeSiteSurvey(site.surveys).outstanding.length} outstanding</strong>
                                  {summarizeSiteSurvey(site.surveys).blocked.length>0&&<span>Reported blockers: {summarizeSiteSurvey(site.surveys).blocked.map(key=>key.replaceAll("_"," ")).join(", ")}</span>}
                                  {summarizeSiteSurvey(site.surveys).outstanding.length>0&&<span>Still to assess: {summarizeSiteSurvey(site.surveys).outstanding.map(key=>key.replaceAll("_"," ")).join(", ")}</span>}
                                  <span>Self-reported observations only. Independent review is required; this does not approve installation or activate service.</span>
                                </div>
                                {surveyKeys.map(checkKey=>{
                                  const prior=site.surveys?.find(item=>item.checkKey===checkKey);
                                  return <div key={checkKey} className="console-site-review-note">
                                    <strong>{checkKey.replaceAll('_',' ')} · {(prior?.finding??'not_assessed').replaceAll('_',' ')}</strong>
                                    {prior&&<span>{prior.note} · v{prior.version}</span>}
                                    {canManagePilotSites&&site.approvalStatus!=='suspended'&&<button type="button" className="console-small-button" disabled={savingSurvey||!principal.recentlyAuthenticated} onClick={()=>setSurveyTarget({siteId:site.id,organizationId:site.organizationId,checkKey,finding:prior?.finding??'not_assessed',note:prior?.note??'',version:prior?.version??0})}>Record observation</button>}
                                  </div>;
                                })}
                                {surveyTarget?.siteId===site.id&&surveyTarget.organizationId===selected.id&&<form className="console-pilot-form" onSubmit={submitSiteSurvey}>
                                  <h4>{surveyTarget.checkKey.replaceAll('_',' ')}</h4>
                                  <label>Finding<select value={surveyTarget.finding} onChange={event=>setSurveyTarget(old=>old?{...old,finding:event.target.value}:null)}>
                                    <option value="not_assessed">Not assessed</option><option value="reported_suitable">Reported suitable</option><option value="reported_blocked">Reported blocked</option>
                                  </select></label>
                                  <label>Observation (no credentials)<input required minLength={15} maxLength={500} value={surveyTarget.note} onChange={event=>setSurveyTarget(old=>old?{...old,note:event.target.value}:null)}/></label>
                                  <button className="console-action" disabled={savingSurvey||!principal.recentlyAuthenticated}>Save observation</button>
                                  <button type="button" className="console-small-button" disabled={savingSurvey} onClick={()=>setSurveyTarget(null)}>Cancel</button>
                                </form>}
                              </details>
                              {site.reviewedAt && <div className="console-site-review-note">
                                <strong>Latest field-survey review · {new Date(site.reviewedAt).toLocaleDateString()}</strong>
                                <span>{site.reviewNote}</span>
                              </div>}
                              {site.reviewHistory.length > 0 && <details className="console-site-review-history">
                                <summary>Review history ({site.reviewVersion})</summary>
                                <ol>{site.reviewHistory.map(entry => (
                                  <li key={entry.id}>
                                    <strong>{entry.priorStatus} → {entry.newStatus}</strong>
                                    <small>{new Date(entry.reviewedAt).toLocaleString()}</small>
                                    <span>{entry.note}</span>
                                  </li>
                                ))}</ol>
                              </details>}
                              {principal.platformAdmin && <button type="button"
                                className="console-small-button" disabled={!principal.recentlyAuthenticated || savingReview}
                                onClick={() => openSiteReview(site)}>Review site documentation</button>}
                              <div className="console-gateway-list">
                                {site.gateways.length === 0 && <span className="console-pilot-empty">
                                  No gateways proposed yet</span>}
                                {site.gateways.map((gateway) => (
                                  <div className="console-gateway" key={gateway.id}>
                                    <Wifi size={15}/>
                                    <div><strong>{gateway.publicLabel || gateway.nasId}</strong>
                                      <small>NAS ID: {gateway.nasId}</small>
                                      <small>{gateway.labKeyProof
                                        ? 'Lab software-key possession: '+
                                          (gateway.labKeyProof.current?'current':'stale after gateway changes')+
                                          ' · physical device NOT verified or paired'
                                        : 'Lab software-key possession: not tested · router unpaired'}</small>
                                      <small>{gateway.hardware
                                        ? 'Claimed MikroTik '+gateway.hardware.model+' · serial '+
                                          gateway.hardware.serialNumber+' · MAC '+gateway.hardware.baseMac+
                                          ' · not hardware verified'
                                        : 'Physical hardware labels: not recorded; unpaired'}</small>
                                      <small>Self-reported field checks: {gateway.fieldChecks.length}/5 · no independent hardware verification</small>
                                      <small>{gateway.checklistReview
                                        ? 'Platform documentation review: '+gateway.checklistReview.decision+
                                          (gateway.checklistReview.current?' (current)':' (stale — review again)')+
                                          ' · router not paired'
                                        : 'Platform documentation review: not yet performed'}</small>
                                      {gateway.checklistReview && <small>
                                        {gateway.checklistReview.note} · {new Date(gateway.checklistReview.reviewedAt).toLocaleString('en-GH')}
                                      </small>}
                                      {gateway.fieldChecks.length>0 && <details className="console-gateway-findings">
                                        <summary>View observations</summary>
                                        {gateway.fieldChecks.map(check=>(
                                          <div key={check.id}>
                                            <strong>{gatewayCheckLabels[check.checkKey]}: {check.reportedStatus.replaceAll('_',' ')}</strong>
                                            <small>{check.note} · {new Date(check.reportedAt).toLocaleString()}</small>
                                          </div>
                                        ))}
                                      </details>}
                                    </div>
                                    <span className={'console-state-pill ' + gateway.status}>{gateway.status}</span>
                                    {canManagePilotSites && site.approvalStatus!=='suspended' && <button type="button"
                                      className="console-small-button" disabled={!principal.recentlyAuthenticated || savingField}
                                      onClick={()=>openGatewayFieldCheck(site,gateway)}>Record field test</button>}
                                    {canManagePilotSites&&site.approvalStatus!=='suspended'&&
                                      <button type="button" className="console-small-button"
                                        disabled={!principal.recentlyAuthenticated||savingHardware}
                                        onClick={()=>openHardwareInventory(site,gateway)}>
                                        {gateway.hardware?'Correct hardware labels':'Record hardware labels'}
                                      </button>}
                                    {canManagePilotSites&&site.approvalStatus==='approved'&&
                                      gateway.hardware&&gateway.checklistReview?.current&&
                                      gateway.checklistReview.decision==='accepted'&&
                                      <button type="button" className="console-small-button"
                                        disabled={!principal.recentlyAuthenticated||savingLab}
                                        onClick={()=>openLabKeyProof(site,gateway)}>
                                        Lab software-key challenge
                                      </button>}
                                    {principal.platformAdmin && site.approvalStatus==='approved' &&
                                      <button type="button" className="console-small-button"
                                        disabled={!principal.recentlyAuthenticated || savingChecklist}
                                        onClick={()=>openChecklistReview(site,gateway)}>
                                        Review gateway checklist
                                      </button>}
                                  </div>
                                ))}
                              </div>
                            </article>
                          ))}
                        </div>
                      )}
                      {canManagePilotSites && (
                        <>
                          <form className="console-pilot-form" onSubmit={registerPilotSite}>
                            <h4>Register a pilot site</h4>
                            <div className="console-pilot-grid">
                              <label>Site name<input required minLength={3} maxLength={120} value={siteForm.name}
                                placeholder="Accra Central pilot"
                                onChange={event => setSiteForm(old => ({...old,name:event.target.value}))}/></label>
                              <label>Region or province<input required minLength={2} maxLength={100} value={siteForm.region}
                                placeholder="Greater Accra"
                                onChange={event => setSiteForm(old => ({...old,region:event.target.value}))}/></label>
                              <label>Country code<input required minLength={2} maxLength={2} pattern="[A-Z]{2}"
                                value={siteForm.countryCode}
                                onChange={event => setSiteForm(old => ({...old,countryCode:event.target.value.toUpperCase()}))}/></label>
                              <label>Street address<input required minLength={8} maxLength={500} value={siteForm.addressText}
                                placeholder="Full location and nearby landmark"
                                onChange={event => setSiteForm(old => ({...old,addressText:event.target.value}))}/></label>
                              <label>Site type<select value={siteForm.siteKind} onChange={event=>setSiteForm(old=>({...old,siteKind:event.target.value}))}>
                                {['unspecified','rural_community','market','school','health_facility','worship','event','business','transit','other'].map(v=><option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}
                              </select></label>
                              <label>Proposed backhaul<select value={siteForm.proposedBackhaul} onChange={event=>setSiteForm(old=>({...old,proposedBackhaul:event.target.value}))}>
                                {['unknown','satellite','fibre','fixed_wireless','mobile','hybrid'].map(v=><option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}
                              </select></label>
                              <label>Proposed power<select value={siteForm.proposedPower} onChange={event=>setSiteForm(old=>({...old,proposedPower:event.target.value}))}>
                                {['unknown','grid','solar_battery','grid_battery','hybrid'].map(v=><option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}
                              </select></label>
                              <label>Estimated peak users (optional)<input type="number" min={1} max={10000} step={1} value={siteForm.estimatedPeakUsers}
                                onChange={event=>setSiteForm(old=>({...old,estimatedPeakUsers:event.target.value}))}/></label>
                              <label>Latitude (optional)<input type="number" step="any" min={-90} max={90}
                                value={siteForm.latitude} placeholder="5.6037"
                                onChange={event => setSiteForm(old => ({...old,latitude:event.target.value}))}/></label>
                              <label>Longitude (optional)<input type="number" step="any" min={-180} max={180}
                                value={siteForm.longitude} placeholder="-0.1870"
                                onChange={event => setSiteForm(old => ({...old,longitude:event.target.value}))}/></label>
                            </div>
                            <button className="console-action" disabled={savingSite || !principal.recentlyAuthenticated}>
                              {savingSite && <Loader2 size={15} className="animate-spin"/>} Register pending site
                            </button>
                          </form>
                          {pilotSites.length > 0 && (
                            <form className="console-pilot-form" onSubmit={registerPilotGateway}>
                              <h4>Propose a MikroTik gateway</h4>
                              <div className="console-pilot-grid">
                                <label>Pilot site<select required value={gatewayForm.siteId}
                                  onChange={event => setGatewayForm(old => ({...old,siteId:event.target.value}))}>
                                  <option value="">Select a pilot site</option>
                                  {pilotSites.filter(site => site.approvalStatus !== 'suspended').map(site => (
                                    <option key={site.id} value={site.id}>{site.name}</option>
                                  ))}
                                </select></label>
                                <label>NAS identifier<input required minLength={5} maxLength={80}
                                  value={gatewayForm.nasId} placeholder="LWC-ACC-GW-001"
                                  onChange={event => setGatewayForm(old => ({...old,nasId:event.target.value}))}/></label>
                                <label>Router label (optional)<input maxLength={120}
                                  value={gatewayForm.publicLabel} placeholder="Pilot lobby router"
                                  onChange={event => setGatewayForm(old => ({...old,publicLabel:event.target.value}))}/></label>
                              </div>
                              <button className="console-action" disabled={savingGateway || !principal.recentlyAuthenticated}>
                                {savingGateway && <Loader2 size={15} className="animate-spin"/>} Save proposed gateway
                              </button>
                            </form>
                          )}
                        </>
                      )}
                      <div className="console-section-divider"/>
                      <h3 className="console-section-heading"><Users size={17}/> Team and permissions</h3>
                      {!canViewMembers ? (
                        <p className="console-empty">Viewer access does not include member details or administrative changes.</p>
                      ) : (
                        <>
                          {loadingMembers ? <p className="console-empty"><Loader2 size={15} className="animate-spin"/> Loading team…</p> : (
                            <div className="console-member-list">
                              {members.length === 0 && <p className="console-empty">No team members assigned yet.</p>}
                              {members.map((member) => (
                                <div className="console-member" key={member.customerId}>
                                  <span className="console-member-avatar"><Users size={15}/></span>
                                  <span><strong>{member.displayName}</strong><small>{member.email}</small></span>
                                  <em>{member.role.replace('_', ' ')} · {member.status}</em>
                                  {member.status === 'active'
                                    && (principal.platformAdmin || member.role === 'partner_viewer') && (
                                    <button type="button" className="console-revoke-member"
                                      disabled={revokingMemberId !== null || !principal.recentlyAuthenticated}
                                      onClick={() => setMemberPendingRevocation(member)}>
                                      {revokingMemberId === member.customerId ? 'Revoking…' : 'Revoke'}
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                          <form className="console-member-form" onSubmit={assignMember}>
                            <p>Add an <strong>existing, email-verified account</strong>. Partner administrators can grant viewer access only.</p>
                            <label>Member email<input type="email" required maxLength={254} value={memberForm.email} placeholder="person@example.com"
                              onChange={event => setMemberForm((old) => ({ ...old, email: event.target.value }))}/></label>
                            <label>Assigned role<select value={memberForm.role}
                              onChange={event => setMemberForm((old) => ({ ...old, role: event.target.value as PartnerRole }))}>
                              <option value="partner_viewer">Partner viewer</option>
                              {principal.platformAdmin && <option value="partner_admin">Partner administrator</option>}
                            </select></label>
                            <button className="console-action" disabled={creatingMember || !principal.recentlyAuthenticated}>
                              {creatingMember && <Loader2 size={15} className="animate-spin"/>} Save membership
                            </button>
                          </form>
                        </>
                      )}
                    </>
                  )}
                </section>
              </div>
            )}
            {fieldTarget && (
              <div className="console-dialog-backdrop" role="presentation"
                onMouseDown={event=>{if(event.target===event.currentTarget&&!savingField)setFieldTarget(null);}}>
                <form className="console-dialog console-site-review-dialog" role="dialog"
                  aria-modal="true" aria-labelledby="gateway-field-dialog-title" onSubmit={submitGatewayFieldCheck}>
                  <h2 id="gateway-field-dialog-title">Record gateway field observation</h2>
                  <p><strong>{fieldTarget.gateway.publicLabel||fieldTarget.gateway.nasId}</strong> ·
                    {fieldTarget.site.name}. These are unverified, self-reported findings.
                    Never enter access passwords, API keys or shared secrets.
                    Recording a pass will not activate or pair a router.</p>
                  <label>Inspection item
                    <select value={fieldKey} onChange={event=>{
                      setFieldKey(event.target.value as GatewayCheckKey);
                      setFieldStatus('not_tested');setFieldNote('');
                    }}>
                      {(Object.entries(gatewayCheckLabels) as [GatewayCheckKey,string][]).map(([key,label])=>(
                        <option value={key} key={key}>{label}</option>
                      ))}
                    </select>
                  </label>
                  <label>Self-reported result
                    <select value={fieldStatus}
                      onChange={event=>setFieldStatus(event.target.value as typeof fieldStatus)}>
                      <option value="not_tested">Not tested</option>
                      <option value="reported_pass">Reported pass (unverified)</option>
                      <option value="reported_fail">Reported failure</option>
                    </select>
                  </label>
                  <label>Observation note (15–600 characters, no credentials)
                    <textarea value={fieldNote} rows={3} required minLength={15} maxLength={600}
                      onChange={event=>setFieldNote(event.target.value)}
                      placeholder="Describe the observed test, equipment state and remaining work"/>
                  </label>
                  <div className="console-dialog-actions">
                    <button type="button" className="console-small-button" disabled={savingField}
                      onClick={()=>setFieldTarget(null)}>Cancel</button>
                    <button className="console-action" type="submit"
                      disabled={savingField||!principal.recentlyAuthenticated}>
                      {savingField?'Recording…':'Record observation'}
                    </button>
                  </div>
                </form>
              </div>
            )}
            {labTarget&&(
              <div className="console-dialog-backdrop" role="presentation"
                onMouseDown={event=>{
                  if(event.target===event.currentTarget&&!savingLab)setLabTarget(null);
                }}>
                <form className="console-dialog console-site-review-dialog" role="dialog"
                  aria-modal="true" aria-labelledby="gateway-lab-key-title"
                  onSubmit={submitLabKeyProof}>
                  <h2 id="gateway-lab-key-title">Laboratory software-key challenge</h2>
                  <p><strong>{labTarget.gateway.publicLabel||labTarget.gateway.nasId}</strong>
                    {' · '}This proves control of a separate Ed25519 software key,
                    NOT of MikroTik hardware. The issuer and signer must be different
                    authorized administrators. Never paste or upload a private key.
                    No router, RADIUS client or customer service will be activated.</p>
                  <label>Laboratory action
                    <select value={labAction}
                      onChange={event=>setLabAction(event.target.value as typeof labAction)}>
                      {principal?.platformAdmin&&<option value="issue">Issue short-lived challenge (platform only)</option>}
                      <option value="respond">Submit offline signature</option>
                    </select>
                  </label>
                  {labAction==='issue'?<>
                    <label>Ed25519 PUBLIC key — base64 DER/SPKI
                      <textarea required rows={3} value={labPublicKey}
                        onChange={event=>setLabPublicKey(event.target.value)}
                        placeholder="Paste only the public SPKI key generated in a separate lab"/>
                    </label>
                    {labChallengeText&&<>
                      <label>Challenge ID (copy for second administrator)
                        <input readOnly value={labChallengeId}/>
                      </label>
                      <label>Exact challenge string (sign OFFLINE)
                        <textarea readOnly rows={5} value={labChallengeText}/>
                      </label>
                      <small>Expires {labExpiresAt?new Date(labExpiresAt).toLocaleString('en-GH'):'soon'}.
                        Only one valid signing attempt should be submitted; challenge expires
                        after five minutes. A verified signature still does not identify
                        the physical router.</small>
                    </>}
                  </>:<>
                    <label>Challenge ID
                      <input required value={labChallengeId}
                        onChange={event=>setLabChallengeId(event.target.value)}
                        placeholder="UUID from the issuing administrator"/>
                    </label>
                    <label>Exact signed challenge string
                      <textarea required rows={4} value={labChallengeText}
                        onChange={event=>setLabChallengeText(event.target.value)}
                        placeholder="Paste the complete challenge exactly"/>
                    </label>
                    <label>Ed25519 signature — base64 (not the private key)
                      <textarea required rows={3} value={labSignature}
                        onChange={event=>setLabSignature(event.target.value)}
                        placeholder="Signature created offline using the corresponding private key"/>
                    </label>
                  </>}
                  <div className="console-dialog-actions">
                    <button type="button" className="console-small-button"
                      disabled={savingLab} onClick={()=>setLabTarget(null)}>Close</button>
                    <button type="submit" className="console-action"
                      disabled={savingLab||!principal.recentlyAuthenticated}>
                      {savingLab?'Processing…':labAction==='issue'?'Issue lab challenge':'Verify lab signature'}
                    </button>
                  </div>
                </form>
              </div>
            )}
            {hardwareTarget && (
              <div className="console-dialog-backdrop" role="presentation"
                onMouseDown={event=>{
                  if(event.target===event.currentTarget&&!savingHardware)setHardwareTarget(null);
                }}>
                <form className="console-dialog console-site-review-dialog" role="dialog"
                  aria-modal="true" aria-labelledby="gateway-hardware-label-title"
                  onSubmit={submitHardwareInventory}>
                  <h2 id="gateway-hardware-label-title">Record claimed MikroTik hardware identity</h2>
                  <p><strong>{hardwareTarget.gateway.publicLabel||hardwareTarget.gateway.nasId}</strong>
                    {' · '}{hardwareTarget.site.name}. Enter the model, RouterBOARD
                    serial and factory interface MAC address from the device label or
                    RouterOS screen. This is an unverified claim, not ownership proof
                    or secure pairing. Do not enter a router password or shared secret.</p>
                  <label>RouterBOARD model
                    <input required minLength={3} maxLength={80} value={hardwareForm.model}
                      placeholder="hAP ax3"
                      onChange={event=>setHardwareForm(old=>({...old,model:event.target.value}))}/>
                  </label>
                  <label>Hardware serial number
                    <input required minLength={6} maxLength={40} value={hardwareForm.serialNumber}
                      placeholder="6737057562DD"
                      onChange={event=>setHardwareForm(old=>({...old,serialNumber:event.target.value}))}/>
                  </label>
                  <label>Factory Ethernet interface MAC address
                    <input required maxLength={17} value={hardwareForm.baseMac}
                      placeholder="00:0C:42:00:BE:4A"
                      onChange={event=>setHardwareForm(old=>({...old,baseMac:event.target.value}))}/>
                  </label>
                  <label>Source of label observation
                    <select value={hardwareForm.source}
                      onChange={event=>setHardwareForm(old=>({
                        ...old,source:event.target.value as typeof old.source
                      }))}>
                      <option value="device_label">Physical device label</option>
                      <option value="routerboard_screen">RouterOS RouterBOARD screen</option>
                    </select>
                  </label>
                  <label>Inspection note (20–400 characters; no credentials)
                    <textarea required minLength={20} maxLength={400} rows={3}
                      value={hardwareForm.note}
                      onChange={event=>setHardwareForm(old=>({...old,note:event.target.value}))}
                      placeholder="Describe where the model, serial and interface MAC were observed"/>
                  </label>
                  <div className="console-dialog-actions">
                    <button type="button" className="console-small-button"
                      disabled={savingHardware} onClick={()=>setHardwareTarget(null)}>Cancel</button>
                    <button type="submit" className="console-action"
                      disabled={savingHardware||!principal.recentlyAuthenticated}>
                      {savingHardware?'Recording…':'Save reported labels'}
                    </button>
                  </div>
                </form>
              </div>
            )}
            {checklistTarget && (
              <div className="console-dialog-backdrop" role="presentation"
                onMouseDown={event=>{
                  if(event.target===event.currentTarget&&!savingChecklist)setChecklistTarget(null);
                }}>
                <form className="console-dialog console-site-review-dialog" role="dialog"
                  aria-modal="true" aria-labelledby="gateway-checklist-review-title"
                  onSubmit={submitChecklistReview}>
                  <h2 id="gateway-checklist-review-title">Platform review of gateway documentation</h2>
                  <p><strong>{checklistTarget.gateway.publicLabel||checklistTarget.gateway.nasId}</strong>
                    {' · '}{checklistTarget.site.name}. This only evaluates five self-reported
                    installation checks. It does not verify hardware, pair a gateway,
                    create RADIUS credentials or activate customer access.
                    To accept, every latest finding must be a reported pass and a different
                    person must have submitted each field report.</p>
                  <label>Documentation decision
                    <select value={checklistDecision}
                      onChange={event=>setChecklistDecision(event.target.value as typeof checklistDecision)}>
                      <option value="rejected">Reject documentation</option>
                      <option value="accepted">Accept documentation (not hardware)</option>
                    </select>
                  </label>
                  <label>Platform review reason (20–500 characters, no secrets)
                    <textarea required rows={3} minLength={20} maxLength={500}
                      value={checklistNote}
                      onChange={event=>setChecklistNote(event.target.value)}
                      placeholder="Explain which reported checks and documents were reviewed"/>
                  </label>
                  <div className="console-dialog-actions">
                    <button type="button" className="console-small-button"
                      disabled={savingChecklist} onClick={()=>setChecklistTarget(null)}>Cancel</button>
                    <button type="submit" className="console-action"
                      disabled={savingChecklist||!principal.recentlyAuthenticated}>
                      {savingChecklist?'Saving review…':'Record documentation review'}
                    </button>
                  </div>
                </form>
              </div>
            )}
            {reviewSite && (
              <div className="console-dialog-backdrop" role="presentation"
                onMouseDown={event => { if (event.target === event.currentTarget && !savingReview) setReviewSite(null); }}>
                <form className="console-dialog console-site-review-dialog" role="dialog"
                  aria-modal="true" aria-labelledby="site-review-heading" onSubmit={submitSiteReview}>
                  <h2 id="site-review-heading">Review site documentation</h2>
                  <p><strong>{reviewSite.name}</strong> · Current: {reviewSite.approvalStatus}.
                    This decision reviews the field-survey record only. It cannot pair a router
                    or activate customer Wi-Fi service.</p>
                  <label>Review decision
                    <select value={reviewDecision}
                      onChange={event => setReviewDecision(event.target.value as PilotReviewState)}>
                      {reviewSite.approvalStatus === 'pending' && <>
                        <option value="approved">Approve documentation</option>
                        <option value="suspended">Suspend site</option>
                      </>}
                      {reviewSite.approvalStatus === 'approved' &&
                        <option value="suspended">Suspend site</option>}
                      {reviewSite.approvalStatus === 'suspended' &&
                        <option value="pending">Return to pending review</option>}
                    </select>
                  </label>
                  <label>Review note (required)
                    <textarea required minLength={12} maxLength={500} rows={4}
                      value={reviewNote} onChange={event => setReviewNote(event.target.value)}
                      placeholder="Document the site inspection or reason for this decision"/>
                  </label>
                  <div className="console-dialog-actions">
                    <button type="button" className="console-small-button"
                      disabled={savingReview} onClick={() => setReviewSite(null)}>Cancel</button>
                    <button type="submit" className="console-action"
                      disabled={savingReview || !principal.recentlyAuthenticated}>
                      {savingReview ? 'Recording…' : 'Record review'}
                    </button>
                  </div>
                </form>
              </div>
            )}
            {memberPendingRevocation && (
              <div className="console-dialog-backdrop" role="presentation"
                onMouseDown={(event) => { if (event.target === event.currentTarget) setMemberPendingRevocation(null); }}>
                <div className="console-dialog" role="alertdialog" aria-modal="true"
                  aria-labelledby="console-revoke-title" aria-describedby="console-revoke-description">
                  <h2 id="console-revoke-title">Revoke team access?</h2>
                  <p id="console-revoke-description">
                    Revoke {memberPendingRevocation.displayName} ({memberPendingRevocation.email}) from
                    {selected ? ' ' + selected.name : ' this organization'}? Their existing customer
                    account remains active, but they will lose access to this organization immediately.
                  </p>
                  <div className="console-dialog-actions">
                    <button type="button" className="console-small-button" onClick={() => setMemberPendingRevocation(null)}>
                      Cancel
                    </button>
                    <button type="button" className="console-revoke-confirm"
                      onClick={() => { void revokeMember(memberPendingRevocation); }}>
                      Revoke access
                    </button>
                  </div>
                </div>
              </div>
            )}
            <div className="console-footer"><Wifi size={16}/> All partner records and access roles are for isolated development.
              Network infrastructure, supplier integrations and customer payments are disabled.</div>
          </>
        )}
      </main>
    </div>
  );
}
