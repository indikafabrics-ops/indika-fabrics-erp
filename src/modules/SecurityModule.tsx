import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { once } from '../lib/once';
import { isHashed, hashPassword } from '../lib/password';
import { supabase, errMsg } from '../lib/supabase';
import { ALL_MENU_KEYS, MENU_ITEMS, MENU_GROUP, GROUP_TITLE, ADMIN_ONLY_MENUS, type MenuGroup, type MenuKey, type UserRole } from '../lib/constants';
import { getDefaultMenusForRole, getEffectiveMenus, normalizeRole } from '../lib/helpers';
import { loadShowroomLinks, loadPartyLinks, setShowroomLink, setPartyLink } from '../lib/showroomUsers';
import { getSettings } from '../lib/settings';
import { confirmDeleteRow } from '../lib/deleteGuard';
import { safeDeleteRow } from '../lib/recycle';
import { ErrorBanner, StatCard, TableWrap, notify, styles } from '../components/ui';
import { tr } from '../lib/i18n';

export default function SecurityModule({ currentUser }: { currentUser: any }) {
  const [users, setUsers] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('OFFICE');
  const [showroomName, setShowroomName] = useState('');
  const [partyName, setPartyName] = useState(''); const [editParty, setEditParty] = useState('');
  const [editShowroom, setEditShowroom] = useState('');
  const [saving, setSaving] = useState(false);

  const [editingId, setEditingId] = useState<any>(null);
  const [editName, setEditName] = useState('');
  const [editMobile, setEditMobile] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('OFFICE');
  const [updatingId, setUpdatingId] = useState<any>(null);

  const [rightsUserId, setRightsUserId] = useState<any>(null);
  const [selectedRights, setSelectedRights] = useState<MenuKey[]>([]);
  const [savingRights, setSavingRights] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  const loadUsers = useCallback(async () => {
    const { data, error: err } = await supabase.from('pommys_users').select('*').order('id', { ascending: true });
    if (err) setError(tr('பயனர்களை ஏற்ற முடியவில்லை: ', 'Could not load users: ') + errMsg(err));
    else { setError(''); const links = await loadShowroomLinks(); const pl = await loadPartyLinks(); setUsers((data || []).map((u: any) => (links[String(u.id)] ? { ...u, role: 'SHOWROOM', showroom: links[String(u.id)] } : pl[String(u.id)] ? { ...u, party: pl[String(u.id)] } : u))); }
  }, []);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  const countOf = (r: UserRole) => users.filter(u => normalizeRole(u.role) === r).length;

  const quotaOf = (r: UserRole) => (r === 'OFFICE' ? getSettings().maxOffice : getSettings().maxSalesman);
  const checkQuota = (targetRole: UserRole, excludeUserId?: any): boolean => {
    const others = users.filter(u => u.id !== excludeUserId);
    const n = others.filter(u => normalizeRole(u.role) === targetRole).length;
    if (targetRole === 'ADMIN' && n >= 1) { notify(tr('வரம்பு: ஒரு அட்மின் கணக்கு மட்டுமே அனுமதி.', 'Limit: only one Admin account is allowed.'), 'err'); return false; }
    if ((targetRole === 'OFFICE' || targetRole === 'SALESMAN') && n >= quotaOf(targetRole)) { notify(tr(`வரம்பு: அதிகபட்சம் ${quotaOf(targetRole)} ${targetRole} கணக்குகள் மட்டுமே (செட்டிங்ஸில் மாற்றலாம்).`, `Limit: at most ${quotaOf(targetRole)} ${targetRole} accounts (can be changed in Settings).`), 'err'); return false; }
    return true;
  };

  const mobileTaken = (m: string, excludeId?: any) => users.some(u => String(u.mobile_number).trim() === m.trim() && u.id !== excludeId);

  const handleAddUser = once('SecurityModule.tsx:handleAddUser:57', async (e: FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !mobile.trim() || !password.trim()) return notify(tr('பெயர், மொபைல், பாஸ்வேர்டு மூன்றும் தேவை.', 'Name, Mobile and Password are all required.'), 'err');
    if (password.trim().length < 8) return notify(tr('பாஸ்வேர்டு குறைந்தது 8 எழுத்து இருக்க வேண்டும்.', 'Password must be at least 8 characters.'), 'err');
    if (mobileTaken(mobile)) return notify(tr('இந்த மொபைல் எண்ணுக்கு ஏற்கனவே கணக்கு உள்ளது.', 'An account already exists for this mobile number.'), 'err');
    if (role === 'SHOWROOM' && !showroomName.trim()) return notify(tr('ஷோரூம் பெயர் தேவை.', 'Showroom name is required.'), 'err');
    if (!checkQuota(role)) return;
    setSaving(true);
    try {
      // a Showroom login is stored as CUSTOMER + a Showroom link (no database change needed)
      const { data: ins, error: insErr } = await supabase.from('pommys_users').insert([{
        full_name: fullName.trim(), mobile_number: mobile.trim(), password: await hashPassword(password.trim()), role: role === 'SHOWROOM' ? 'CUSTOMER' : role, allowed_menus: getDefaultMenusForRole(role)
      }]).select('id');
      if (insErr) throw insErr;
      if (role === 'SHOWROOM' || (role === 'CUSTOMER' && partyName.trim())) {
        const id = ins && ins[0] ? ins[0].id : (await supabase.from('pommys_users').select('id').eq('mobile_number', mobile.trim()).limit(1)).data?.[0]?.id;
        if (id === undefined) throw new Error(tr('பயனர் ஐடி கிடைக்கவில்லை.', 'User id not found.'));
        if (role === 'SHOWROOM') await setShowroomLink(id, showroomName.trim()); else await setPartyLink(id, partyName.trim());
      }
      notify(tr(`✅ ${fullName.trim()} (${role}) சேர்க்கப்பட்டது.`, `✅ ${fullName.trim()} (${role}) added.`));
      setFullName(''); setMobile(''); setPassword(''); setShowroomName(''); setPartyName('');
      await loadUsers();
    } catch (err: any) {
      notify(tr('பயனரைச் சேர்க்க முடியவில்லை: ', 'Could not add user: ') + errMsg(err), 'err');
    } finally {
      setSaving(false);
    }
  });

  const startEdit = (u: any) => {
    setRightsUserId(null);
    setEditingId(u.id);
    setEditName(u.full_name || '');
    setEditMobile(u.mobile_number || '');
    setEditPassword('');
    setEditRole(normalizeRole(u.role)); setEditShowroom(u.showroom || ''); setEditParty(u.party || '');
  };

  const handleSaveEdit = async (u: any) => {
    if (!editName.trim() || !editMobile.trim()) return notify(tr('பெயர், மொபைல் தேவை.', 'Name and Mobile are required.'), 'err');
    if (mobileTaken(editMobile, u.id)) return notify(tr('இந்த மொபைல் எண் வேறொரு கணக்கில் உள்ளது.', 'This mobile number is on another account.'), 'err');
    const roleChanged = normalizeRole(u.role) !== editRole;
    if (roleChanged && u.id === currentUser?.id) return notify(tr('உங்கள் சொந்த பங்கை மாற்ற முடியாது (அட்மின் தன்னைத் தானே பூட்டிக்கொள்ளும் அபாயம்).', 'You cannot change your own role (risk of locking out the Admin).'), 'err');
    if (roleChanged && !checkQuota(editRole, u.id)) return;
    setUpdatingId(u.id);
    try {
      if (editRole === 'SHOWROOM' && !editShowroom.trim()) { notify(tr('ஷோரூம் பெயர் தேவை.', 'Showroom name is required.'), 'err'); return; }
      const patch: any = { full_name: editName.trim(), mobile_number: editMobile.trim(), role: editRole === 'SHOWROOM' ? 'CUSTOMER' : editRole };
      if (editPassword.trim() && editPassword.trim().length < 8) { notify(tr('பாஸ்வேர்டு குறைந்தது 8 எழுத்து இருக்க வேண்டும்.', 'Password must be at least 8 characters.'), 'err'); return; }
      if (editPassword.trim()) patch.password = await hashPassword(editPassword.trim());
      // a new role must not keep the old role's menu rights
      if (roleChanged) patch.allowed_menus = getDefaultMenusForRole(editRole);
      const { error: updErr } = await supabase.from('pommys_users').update(patch).eq('id', u.id);
      if (updErr) throw updErr;
      await setShowroomLink(u.id, editRole === 'SHOWROOM' ? editShowroom.trim() : null);
      await setPartyLink(u.id, editRole === 'CUSTOMER' && editParty.trim() ? editParty.trim() : null);
      notify(tr('✅ பயனர் புதுப்பிக்கப்பட்டார்.', '✅ User updated.'));
      setEditingId(null);
      await loadUsers();
    } catch (err: any) {
      notify(tr('புதுப்பிக்க முடியவில்லை: ', 'Update failed: ') + errMsg(err), 'err');
    } finally {
      setUpdatingId(null);
    }
  };

  const openRights = (u: any) => {
    setEditingId(null);
    setRightsUserId(u.id);
    setSelectedRights(getEffectiveMenus(u));
  };

  const toggleRight = (key: MenuKey) =>
    setSelectedRights(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]));

  const handleSaveRights = async (userId: any) => {
    const clean = selectedRights.filter(k => !ADMIN_ONLY_MENUS.includes(k));
    const finalMenus: MenuKey[] = clean.length > 0 ? clean : ['catalog'];
    setSavingRights(true);
    try {
      const { error: updErr } = await supabase.from('pommys_users').update({ allowed_menus: finalMenus }).eq('id', userId);
      if (updErr) throw updErr;
      notify(tr('✅ மெனு உரிமைகள் சேமிக்கப்பட்டன. (அடுத்த உள்நுழைவில் பொருந்தும்)', '✅ Menu rights saved. (Applies at next login)'));
      setRightsUserId(null);
      await loadUsers();
    } catch (err: any) {
      notify(tr('உரிமைகளைச் சேமிக்க முடியவில்லை: ', 'Could not save rights: ') + errMsg(err), 'err');
    } finally {
      setSavingRights(false);
    }
  };

  const handleDelete = async (u: any) => {
    if (u.id === currentUser?.id) return notify(tr('தற்போது உள்நுழைந்துள்ள கணக்கை நீக்க முடியாது.', 'The currently logged-in account cannot be deleted.'), 'err');
    try {
      const lines = await confirmDeleteRow('pommys_users', u, `User "${u.full_name}" (${u.mobile_number})`, true);
      if (!lines) return;
      await safeDeleteRow('pommys_users', u, `User: ${u.full_name} (${u.mobile_number})`, lines);
      try { await setShowroomLink(u.id, null); await setPartyLink(u.id, null); } catch { /* links only */ }
      loadUsers();
    } catch (e: any) { notify(tr('நீக்க முடியவில்லை: ', 'Delete failed: ') + errMsg(e), 'err'); }
  };

  const plainCount = users.filter(u => u.password && !isHashed(u.password)).length;
  const [hashing, setHashing] = useState(false);
  const hashAll = async () => {
    if (!window.confirm(tr(`${plainCount} பயனரின் பாஸ்வேர்டை மீள முடியாதபடி பாதுகாப்பாக்கவா?

• அவர்கள் அதே பாஸ்வேர்டில் உள்நுழையலாம்.
• இனி அட்மினாலும் அவற்றைப் பார்க்க முடியாது.
• மறந்தால் திருத்தம் மூலம் புதிய பாஸ்வேர்டு அமைக்க வேண்டும்.`, `Irreversibly secure the passwords of ${plainCount} user(s)?

• They can log in with the same password.
• Even Admin can no longer see them.
• If forgotten, a new password must be set via Edit.`))) return;
    setHashing(true);
    let ok = 0;
    try {
      for (const u of users.filter(x => x.password && !isHashed(x.password))) {
        const { error: e } = await supabase.from('pommys_users').update({ password: await hashPassword(String(u.password)) }).eq('id', u.id);
        if (!e) ok++;
      }
      notify(tr(`✅ ${ok} பாஸ்வேர்டு பாதுகாப்பாக்கப்பட்டது.`, `✅ ${ok} password(s) secured.`), ok === plainCount ? 'ok' : 'err');
      await loadUsers();
    } catch (e: any) { notify(errMsg(e), 'err'); } finally { setHashing(false); }
  };
  const rightsTarget = users.find(u => u.id === rightsUserId);
  const smallBtn = (bg: string, color: string, border: string) => ({ background: bg, color, border: `1px solid ${border}`, padding: '4px 8px', borderRadius: '6px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' as const });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {error && <ErrorBanner message={error} onRetry={loadUsers} />}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px' }}>
        <StatCard label={tr('அட்மின் ஒதுக்கீடு', 'ADMIN QUOTA')} value={`${countOf('ADMIN')} / 1`} color="#dc2626" />
        <StatCard label={tr('ஆபீஸ் ஊழியர் ஒதுக்கீடு', 'OFFICE STAFF QUOTA')} value={`${countOf('OFFICE')} / ${getSettings().maxOffice}`} color="#2563eb" />
        <StatCard label={tr('சேல்ஸ்மேன் ஒதுக்கீடு', 'SALESMAN QUOTA')} value={`${countOf('SALESMAN')} / ${getSettings().maxSalesman}`} color="#d97706" />
        <StatCard label={tr('வாடிக்கையாளர்கள் (வரம்பற்றவை)', 'CUSTOMERS (UNLIMITED)')} value={`${countOf('CUSTOMER')} / ∞`} color="#059669" />
      </div>
      {plainCount > 0 && (
        <div style={{ background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 8, padding: '10px 14px', fontSize: 13 }}>
          {tr(`🔓 ${plainCount} பயனரின் பாஸ்வேர்டு இன்னும் சாதாரண எழுத்தாகவே சேமிக்கப்பட்டுள்ளது (அவர்கள் அடுத்த முறை உள்நுழையும்போது தானாகப் பாதுகாப்பாகும்).`, `🔓 ${plainCount} user(s) still have their password stored as plain text (it becomes secure automatically at their next login).`)}
          <div style={{ marginTop: 6 }}>
            <button type="button" disabled={hashing} onClick={hashAll} style={styles.primaryBtn}>{hashing ? '...' : tr('🔒 எல்லோரையும் இப்போதே பாதுகாப்பாக்கு', '🔒 Secure everyone now')}</button>
            <div style={{ fontSize: 11, color: '#92400e', marginTop: 4 }}>{tr(`⚠️ இதன் பிறகு அட்மினாலும் யாருடைய பாஸ்வேர்டையும் பார்க்க முடியாது. முன்பே தேவையானவற்றைக் குறித்துக்கொள்ளுங்கள். மறந்தால் திருத்தம் மூலம் புதிய பாஸ்வேர்டு அமைக்கலாம்; உள்நுழைவு தொடர்ந்து அதே பாஸ்வேர்டில் வேலை செய்யும்.`, `⚠️ After this, even Admin cannot see anyone's password. Note down what you need beforehand. If forgotten, set a new password via Edit; login keeps working with the same password.`)}</div>
          </div>
        </div>
      )}

      <div style={styles.card}>
        <h4 style={{ margin: '0 0 14px 0', color: '#0f172a' }}>{tr(`➕ புதிய பயனர் உள்நுழைவை உருவாக்கு`, `➕ Create New User Login`)}</h4>
        <form onSubmit={handleAddUser} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
          <input type="text" placeholder={tr('முழுப் பெயர் / ஷோரூம் பெயர்', 'Full Name / Shop Name')} value={fullName} onChange={e => setFullName(e.target.value)} style={styles.input} />
          <input type="text" placeholder={tr('மொபைல் எண் (பயனர் பெயர்)', 'Mobile Number (Username)')} value={mobile} onChange={e => setMobile(e.target.value)} style={styles.input} />
          <input type="text" autoComplete="off" placeholder={tr('பாஸ்வேர்டு (குறைந்தது 8 எழுத்து)', 'Password (at least 8 characters)')} value={password} onChange={e => setPassword(e.target.value)} style={styles.input} />
          <select value={role} onChange={e => setRole(e.target.value as UserRole)} style={styles.input}>
            <option value={tr('ஆபீஸ்', 'OFFICE')}>{tr(`ஆபீஸ் (அதிகபட்சம் 5)`, `OFFICE (Max 5)`)}</option>
            <option value={tr('சேல்ஸ்மேன்', 'SALESMAN')}>{tr(`சேல்ஸ்மேன் (அதிகபட்சம் 5)`, `SALESMAN (Max 5)`)}</option>
            <option value={tr('வாடிக்கையாளர்', 'CUSTOMER')}>{tr(`வாடிக்கையாளர் (வரம்பற்றது)`, `CUSTOMER (Unlimited)`)}</option>
            <option value={tr('ஷோரூம்', 'SHOWROOM')}>{tr(`ஷோரூம் (ஒரு ஷோரூமுக்கு ஒரு உள்நுழைவு)`, `SHOWROOM (one login per showroom)`)}</option>
            <option value={tr('அட்மின்', 'ADMIN')}>{tr(`அட்மின் (அதிகபட்சம் 1)`, `ADMIN (Max 1)`)}</option>
          </select>
          {role === 'SHOWROOM' && <input type="text" placeholder={tr('ஷோரூம் பெயர் (ஸ்டாக்கில் உள்ளபடி)', 'Showroom name (as in stock)')} value={showroomName} onChange={e => setShowroomName(e.target.value)} style={styles.input} />}
          {role === 'CUSTOMER' && <input type="text" placeholder={tr('பார்ட்டி பெயர் (ஆர்டர் போட — பார்ட்டி மாஸ்டரில் உள்ளபடி; விருப்பம்)', 'Party name (to place orders — as in Party Master; optional)')} value={partyName} onChange={e => setPartyName(e.target.value)} style={styles.input} />}
          <button type="submit" disabled={saving} style={styles.primaryBtn}>{saving ? 'Saving...' : '+ Add User'}</button>
        </form>
      </div>

      {rightsTarget && (
        <div style={{ ...styles.card, border: '2px solid #2563eb', background: '#f8fafc' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
            <h4 style={{ margin: 0, color: '#0f172a' }}>{tr(`🔐 மெனு உரிமைகள்:`, `🔐 Menu Rights:`)} <span style={{ color: '#2563eb' }}>{rightsTarget.full_name}</span> ({normalizeRole(rightsTarget.role)})</h4>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button type="button" onClick={() => setSelectedRights(ALL_MENU_KEYS.filter(k => !ADMIN_ONLY_MENUS.includes(k)))} style={{ ...styles.secondaryBtn, padding: '5px 10px', fontSize: '12px' }}>{tr(`எல்லாம் தேர்வு`, `Select All`)}</button>
              <button type="button" onClick={() => setSelectedRights(getDefaultMenusForRole(normalizeRole(rightsTarget.role)))} style={{ ...styles.secondaryBtn, padding: '5px 10px', fontSize: '12px' }}>{tr(`பங்கின் இயல்பு`, `Role Default`)}</button>
            </div>
          </div>
          {/* every menu of the app, grouped like the side menu – a menu added in constants.ts shows up here by itself */}
          {(['main', 'entry', 'report', 'admin'] as MenuGroup[]).map(g => {
            const items = MENU_ITEMS.filter(m => (MENU_GROUP[m.key] || 'admin') === g);
            if (items.length === 0) return null;
            const grantable = items.filter(m => !ADMIN_ONLY_MENUS.includes(m.key)).map(m => m.key);
            const allOn = grantable.every(k => selectedRights.includes(k));
            return (
              <div key={g} style={{ marginBottom: '14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
                  <b style={{ fontSize: '12px', letterSpacing: '1px', color: '#475569' }}>{GROUP_TITLE[g] || '🏠 MAIN'}</b>
                  <button type="button" onClick={() => setSelectedRights(prev => allOn ? prev.filter(k => !grantable.includes(k)) : Array.from(new Set([...prev, ...grantable])))} style={{ ...styles.secondaryBtn, padding: '2px 8px', fontSize: '11px' }}>{allOn ? tr('எல்லாம் நீக்கு', 'Clear all') : tr('எல்லாம் தேர்வு', 'Select all')}</button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '10px' }}>
                  {items.map(m => {
                    const locked = ADMIN_ONLY_MENUS.includes(m.key);
                    const checked = !locked && selectedRights.includes(m.key);
                    return (
                      <label key={m.key} title={locked ? tr('இது அட்மினுக்கு மட்டுமே (பாதுகாப்புக்காக)', 'This is for Admin only (for security)') : ''} style={{ display: 'flex', alignItems: 'center', gap: '8px', background: locked ? '#f1f5f9' : 'white', padding: '10px 12px', borderRadius: '8px', border: checked ? '1px solid #2563eb' : '1px solid #cbd5e1', cursor: locked ? 'not-allowed' : 'pointer', fontSize: '13px', fontWeight: checked ? 'bold' : 'normal', opacity: locked ? 0.6 : 1 }}>
                        <input type="checkbox" checked={checked} disabled={locked} onChange={() => toggleRight(m.key)} />
                        {m.label}{locked ? ' 🔒' : ''}
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => handleSaveRights(rightsTarget.id)} disabled={savingRights} style={styles.successBtn}>{savingRights ? 'Saving Rights...' : '💾 Save User Rights'}</button>
            <button type="button" onClick={() => setRightsUserId(null)} style={styles.secondaryBtn}>{tr(`ரத்து`, `Cancel`)}</button>
          </div>
        </div>
      )}

      <div style={styles.card}>
        <h4 style={{ margin: '0 0 14px 0', color: '#0f172a' }}>{tr(`👥 செயலில் உள்ள பயனர்கள் & உரிமைகள்`, `👥 Active Users & Rights`)}</h4>
        <TableWrap minWidth={760}>
          <thead>
            <tr style={{ background: '#0f172a', color: 'white' }}>
              <th style={styles.thSub}>{tr(`பெயர்`, `Name`)}</th>
              <th style={styles.thSub}>{tr(`மொபைல் (பயனர் பெயர்)`, `Mobile (Username)`)}</th>
              <th style={styles.thSub}>{tr(`பாஸ்வேர்டு`, `Password`)}</th>
              <th style={styles.thSub}>{tr(`பங்கு`, `Role`)}</th>
              <th style={styles.thSub}>{tr(`அனுமதிக்கப்பட்ட மெனுக்கள்`, `Allowed Menus`)}</th>
              <th style={{ ...styles.thSub, textAlign: 'center', width: '230px' }}>{tr(`செயல்`, `Action`)}</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u, idx) => {
              const isEditing = editingId === u.id;
              const r = normalizeRole(u.role);
              const isSelf = u.id === currentUser?.id;
              return (
                <tr key={u.id ?? idx} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}>{isEditing ? <input type="text" value={editName} onChange={e => setEditName(e.target.value)} style={styles.tblInput} /> : <strong>{u.full_name}</strong>}</td>
                  <td style={styles.td}>{isEditing ? <input type="text" value={editMobile} onChange={e => setEditMobile(e.target.value)} style={styles.tblInput} /> : u.mobile_number}</td>
                  <td style={styles.td}>
                    {isEditing ? <input type="text" placeholder={tr('புதிய பாஸ்வேர்டு (காலி = மாற்றம் இல்லை)', 'New password (blank = no change)')} value={editPassword} onChange={e => setEditPassword(e.target.value)} style={styles.tblInput} /> : (
                      <span style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                        {isHashed(u.password) ? <span title={tr('பாதுகாப்பாக்கப்பட்டது — பாஸ்வேர்டைப் பார்க்க முடியாது. மறந்தால் திருத்தத்தில் புதிய பாஸ்வேர்டு அமைக்கவும்', 'Secured — the password cannot be viewed. If forgotten, set a new password in Edit')}>🔒 ••••••</span> : (
                          <>
                            <code>{revealed[u.id] ? u.password : '••••••'}</code>
                            <button type="button" onClick={() => setRevealed(prev => ({ ...prev, [u.id]: !prev[u.id] }))} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px' }} title={tr('காட்டு / மறை', 'Show / Hide')}>{revealed[u.id] ? '🙈' : '👁️'}</button>
                          </>
                        )}
                      </span>
                    )}
                  </td>
                  <td style={styles.td}>
                    {isEditing ? (
                      <select value={editRole} onChange={e => setEditRole(e.target.value as UserRole)} disabled={isSelf} style={styles.tblInput}>
                        <option value={tr('அட்மின்', 'ADMIN')}>{tr(`அட்மின்`, `ADMIN`)}</option><option value={tr('ஆபீஸ்', 'OFFICE')}>{tr(`ஆபீஸ்`, `OFFICE`)}</option><option value={tr('சேல்ஸ்மேன்', 'SALESMAN')}>{tr(`சேல்ஸ்மேன்`, `SALESMAN`)}</option><option value={tr('வாடிக்கையாளர்', 'CUSTOMER')}>{tr(`வாடிக்கையாளர்`, `CUSTOMER`)}</option><option value={tr('ஷோரூம்', 'SHOWROOM')}>{tr(`ஷோரூம்`, `SHOWROOM`)}</option>
                      </select>
                    ) : null}
                    {isEditing && editRole === 'SHOWROOM' ? (
                      <input value={editShowroom} placeholder={tr('ஷோரூம் பெயர்', 'Showroom name')} onChange={e => setEditShowroom(e.target.value)} style={{ ...styles.tblInput, marginTop: 4 }} />
                    ) : null}
                    {isEditing && editRole === 'CUSTOMER' ? (
                      <input value={editParty} placeholder={tr('பார்ட்டி பெயர் (ஆர்டர் போட)', 'Party name (to place orders)')} onChange={e => setEditParty(e.target.value)} style={{ ...styles.tblInput, marginTop: 4 }} />
                    ) : null}
                    {isEditing ? null : (
                      <span style={{ padding: '3px 10px', borderRadius: '12px', fontSize: '11px', fontWeight: 'bold', background: r === 'ADMIN' ? '#fee2e2' : r === 'OFFICE' ? '#dbeafe' : r === 'SALESMAN' ? '#fef3c7' : r === 'SHOWROOM' ? '#ede9fe' : '#dcfce7', color: r === 'ADMIN' ? '#b91c1c' : r === 'OFFICE' ? '#1d4ed8' : r === 'SALESMAN' ? '#b45309' : r === 'SHOWROOM' ? '#6d28d9' : '#15803d' }}>{r === 'SHOWROOM' ? `SHOWROOM — ${u.showroom}` : r === 'CUSTOMER' && u.party ? `CUSTOMER — ${u.party}` : r}</span>
                    )}
                  </td>
                  <td style={styles.td}><span style={{ fontSize: '12px', color: '#334155', fontWeight: 'bold' }}>{tr(`${getEffectiveMenus(u).length} / ${ALL_MENU_KEYS.length} மெனுக்கள்`, `${getEffectiveMenus(u).length} / ${ALL_MENU_KEYS.length} Menus`)}</span></td>
                  <td style={{ ...styles.td, textAlign: 'center' }}>
                    {isEditing ? (
                      <div style={{ display: 'flex', gap: '6px', justifyContent: 'center' }}>
                        <button type="button" onClick={() => handleSaveEdit(u)} disabled={updatingId === u.id} style={{ background: '#059669', color: 'white', border: 'none', padding: '4px 10px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold' }}>{updatingId === u.id ? '...' : 'Save'}</button>
                        <button type="button" onClick={() => setEditingId(null)} style={{ background: '#e2e8f0', color: '#334155', border: 'none', padding: '4px 10px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold' }}>{tr(`ரத்து`, `Cancel`)}</button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: '5px', justifyContent: 'center', flexWrap: 'wrap' }}>
                        <button type="button" onClick={() => openRights(u)} style={smallBtn('#eef2ff', '#4338ca', '#a5b4fc')}>{tr(`🔐 உரிமைகள்`, `🔐 Rights`)}</button>
                        <button type="button" onClick={() => startEdit(u)} style={smallBtn('#dbeafe', '#1d4ed8', '#93c5fd')}>{tr(`✏️ திருத்து`, `✏️ Edit`)}</button>
                        {!isSelf && <button type="button" onClick={() => handleDelete(u)} style={smallBtn('#fee2e2', '#dc2626', '#fca5a5')}>{tr(`நீக்கு`, `Delete`)}</button>}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableWrap>
      </div>
    </div>
  );
}
