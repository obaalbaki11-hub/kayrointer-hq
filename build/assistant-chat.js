export function boundedAssistantHistory(history) {
  return history.slice(-8).map(({ role, content }) => ({ role, content: content.slice(0, 1500) }));
}

export function isAssistantRequestCurrent(state, project, account, epoch, currentProject, currentAccount) {
  return state.epoch === epoch && state.project === project && currentProject?.id === project && (currentAccount?.email || null) === account;
}
