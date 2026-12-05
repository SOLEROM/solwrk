// A skill started for one workload ("Add a role…", … "Handoff note…") or for one of its
// roles ("Why is this role stuck…"): spin it with the workload's folder handed over and show
// its terminal, as Spin in the Skills view does.
// shared/src/skillstart.ts decides what to do; here it is carried out.
import type { SkillRun, SkillValues, SkillView, WorkloadView } from '../../shared/src/protocol.js';
import { NEW_WORKLOAD, newWorkloadSkillStarted, planNewWorkloadSkill, planWorkloadSkill, skillPanelTitle, workloadSkillStarted, type WorkloadSkill } from '../../shared/src/skillstart.js';
import { api } from './api.js';
import { openTerminal, switchWorkload } from './dock.js';
import { toast } from './store.js';

/** Show a skill's session as a terminal panel in the Workloads view. */
export const openSkillTerminal = (id: string, terminalId: string): void => openTerminal(terminalId, skillPanelTitle(id));

let starting = false; // one request at a time: a second click while the first is under way does nothing

/** `extra`: values handed over besides the workload, such as the role from a role's menu. */
export function startWorkloadSkill(entry: WorkloadSkill, workload: WorkloadView, extra: SkillValues = {}): void {
  if (starting) return;
  starting = true;
  const show = (terminalId: string): Promise<void> => switchWorkload(workload.id).then(() => openSkillTerminal(entry.skill, terminalId));
  api.get<SkillView[]>('/api/skills')
    .then(async (skills) => {
      const plan = planWorkloadSkill(entry, skills, workload, extra);
      if (plan.do === 'refuse') return toast(plan.text, true);
      if (plan.do === 'open') {
        await show(plan.terminalId);
        return toast(plan.text, true);
      }
      const run = await api.post<SkillRun>(`/api/skills/${entry.skill}/spin`, { values: plan.values });
      const said = workloadSkillStarted(entry, run, workload.id);
      if (said.open) await show(run.terminalId);
      toast(said.text, said.bad);
    })
    .catch((e: Error) => toast(`The ${entry.skill} skill did not start: ${e.message}`, true))
    .finally(() => { starting = false; });
}

/**
 * "An interview with Claude" of the New workload dialog: spin new-workload with the name and the
 * folder typed there and show its terminal. Resolves to true when a terminal was opened, so the
 * dialog can close; rejects with the reason when nothing can be started, so the dialog can show it.
 */
export async function startNewWorkloadSkill(typed: { name: string; folder: string }): Promise<boolean> {
  const plan = planNewWorkloadSkill(await api.get<SkillView[]>('/api/skills'), typed);
  if (plan.do === 'refuse') throw new Error(plan.text);
  if (plan.do === 'open') {
    openSkillTerminal(NEW_WORKLOAD.skill, plan.terminalId);
    toast(plan.text, true);
    return true;
  }
  const run = await api.post<SkillRun>(`/api/skills/${NEW_WORKLOAD.skill}/spin`, { values: plan.values });
  const said = newWorkloadSkillStarted(run, typed.folder);
  if (!said.open) throw new Error(said.text);
  openSkillTerminal(NEW_WORKLOAD.skill, run.terminalId);
  toast(said.text, said.bad);
  return true;
}
