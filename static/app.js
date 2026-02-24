const { createApp, ref, onMounted, computed } = Vue;

createApp({
    setup() {
        // Nav State
        const currentView = ref('dashboard'); // dashboard | job_detail | group_detail
        const searchQuery = ref('');

        // Data
        const jobs = ref([]);
        const jobGroups = ref([]); // Persistent groups from DB
        const selectedJob = ref(null);
        const currentGroups = ref([]); // Groups for selected Job
        const selectedGroup = ref(null); // Detail group

        const allGroupsStats = ref({});
        const showCreateJobModal = ref(false);

        const createJobName = ref('');
        const createJobGroup = ref('');

        // Flash Feedback
        const flashMessage = ref(null);
        const showFlash = (text, type = 'success') => {
            flashMessage.value = { text, type };
            // Keep errors longer so they can be read
            const duration = type === 'error' ? 10000 : 3000;
            setTimeout(() => {
                if (flashMessage.value && flashMessage.value.text === text) {
                    flashMessage.value = null;
                }
            }, duration);
        };

        const isUpdating = ref(false);

        // Job Editing State
        const newJobLabelKey = ref('');
        const newJobLabelVal = ref('');
        const jobLabelError = ref(''); // Inline error state for job labels

        // Group Editing State
        const newLabelKey = ref('');
        const newLabelVal = ref('');
        const groupLabelError = ref(''); // Inline error state for group labels

        const confirmingDelete = ref({}); // Track deletion confirmation states
        const confirmingRestore = ref(null); // Track bulk import confirmation
        const importProgress = ref(null); // { current, total, errors: [] }

        const initiateDelete = (id) => {
            confirmingDelete.value[id] = true;
        };
        const cancelDelete = (id) => {
            delete confirmingDelete.value[id];
        };

        // API
        const fetchAPI = async (url, method = 'GET', body = null) => {
            const opts = { method, headers: { 'Content-Type': 'application/json' } };
            if (body) opts.body = JSON.stringify(body);
            const res = await fetch(url, opts);
            if (!res.ok) throw new Error(await res.text());
            if (method !== 'DELETE') return res.json();
            return {};
        };

        onMounted(() => {
            refreshJobs();
            refreshJobGroups();
        });

        const refreshJobGroups = async () => {
            const data = await fetchAPI('/api/jobgroups');
            jobGroups.value = data.map(g => g.name);
        };

        const refreshJobs = async () => {
            jobs.value = await fetchAPI('/api/jobs');
            await refreshJobsStatsOnly();

            // Re-sync selectedJob to the new object in the list
            if (selectedJob.value) {
                const updated = jobs.value.find(j => j.id === selectedJob.value.id);
                if (updated) {
                    if (!updated.labels) updated.labels = {};
                    selectedJob.value = updated;
                }
            }
        };

        const refreshJobsStatsOnly = async () => {
            // Parallelize stats fetching (N+1 optimization)
            if (!jobs.value.length) return;

            const statsPromises = jobs.value.map(async (job) => {
                const groups = await fetchAPI(`/api/jobs/${job.id}/groups`);
                let targets = 0;
                groups.forEach(g => {
                    if (g.enabled) {
                        if (g.targets.length > 0 && typeof g.targets[0] === 'string') targets += g.targets.length;
                        else targets += g.targets.filter(t => t.enabled).length;
                    }
                });
                return { jobId: job.id, stats: { groups: groups.length, targets } };
            });

            const results = await Promise.all(statsPromises);
            results.forEach(res => {
                allGroupsStats.value[res.jobId] = res.stats;
            });
        };

        const getCtxStats = (job) => allGroupsStats.value[job.id] || { groups: 0, targets: 0 };

        const getGroupTargetCount = (group) => {
            // Check format
            if (!group.targets || group.targets.length === 0) return 0;
            if (typeof group.targets[0] === 'string') return group.targets.length;
            return group.targets.length;
        };

        // --- Navigation Actions ---

        const openJobDetail = async (job) => {
            selectedJob.value = job;
            // Ensure labels object exists
            if (!selectedJob.value.labels) selectedJob.value.labels = {};
            currentGroups.value = await fetchAPI(`/api/jobs/${job.id}/groups`);
            currentView.value = 'job_detail';
        };

        const openGroupDetail = (group) => {
            selectedGroup.value = { ...group }; // clone
            // Normalize targets to UI model
            selectedGroup.value._uiTargets = (group.targets || []).map(t => {
                const labels = t.labels || {};
                // Ensure required label exists
                if (!labels.instance) labels.instance = '';

                if (typeof t === 'string') return { addr: t, enabled: true, labels: labels, _newKey: '', _newVal: '', _labelError: '' };
                return { ...t, labels: labels, _newKey: '', _newVal: '', _labelError: '' };
            });

            selectedGroup.value._labels = { ...group.labels };
            newLabelKey.value = '';
            newLabelVal.value = '';
            currentView.value = 'group_detail';
        };

        const formatLabels = (labels) => {
            if (!labels) return '';
            return Object.entries(labels).map(([k, v]) => `${k}=${v}`).join(', ');
        };

        const parseLabels = (str) => {
            const labels = {};
            if (!str) return labels;
            str.split(',').forEach(part => {
                const [k, v] = part.split('=').map(s => s.trim());
                if (k && v) labels[k] = v;
            });
            return labels;
        };

        const parseTargetAddr = (target) => {
            let addr = target.addr.trim();
            if (!addr) return;

            // Strip scheme
            addr = addr.replace(/^https?:\/\//, '');

            // Check for path
            const slashIdx = addr.indexOf('/');
            if (slashIdx !== -1) {
                const host = addr.substring(0, slashIdx);
                const path = addr.substring(slashIdx);

                target.addr = host;
                target.labels['__metrics_path__'] = path;
                // Auto-create instance if empty
                if (!target.labels.instance) target.labels.instance = host;
            }
        };

        // --- Job Actions ---
        const openCreateJobModal = () => {
            createJobName.value = '';
            createJobGroup.value = '';
            showCreateJobModal.value = true;
        };

        const createJob = async () => {
            if (!createJobName.value.trim()) return;

            // Default to 'default' if empty
            const group = createJobGroup.value.trim() || 'default';

            try {
                const newJob = await fetchAPI('/api/jobs', 'POST', {
                    name: createJobName.value,
                    group: group
                });
                showCreateJobModal.value = false;
                await refreshJobs();
                await refreshJobGroups();
                showFlash('Job created');
                openJobDetail(newJob);
            } catch (e) { showFlash(e.message, 'error'); }
        };

        const updateJobSettings = async () => {
            if (!selectedJob.value) return;
            await performJobUpdate({
                name: selectedJob.value.name,
                group: selectedJob.value.group,
                labels: selectedJob.value.labels,
                status: selectedJob.value.status
            });
        };

        const performJobUpdate = async (payload) => {
            if (!selectedJob.value) return;
            if (isUpdating.value) return;
            isUpdating.value = true;

            // If group is being updated and is empty, set to default
            if (payload.group !== undefined && (!payload.group || !payload.group.trim())) {
                payload.group = 'default';
                selectedJob.value.group = 'default'; // Update UI state immediately
            }

            try {
                await fetchAPI(`/api/${selectedJob.value.id ? 'jobs/' + selectedJob.value.id : 'jobs'}`, 'PUT', payload);
                showFlash('Job updated');
                await refreshJobs();
                await refreshJobGroups();
            } catch (e) {
                showFlash(e.message, 'error');
                await refreshJobs();
            } finally {
                isUpdating.value = false;
            }
        };

        const updateJobName = async () => {
            await updateJobSettings();
        };

        const filteredJobs = computed(() => {
            if (!searchQuery.value) return jobs.value;
            return jobs.value.filter(j => j.name.toLowerCase().includes(searchQuery.value.toLowerCase()));
        });

        const availableGroups = computed(() => {
            // Combine list from DB and any temporary values in inputs
            const fromDB = jobGroups.value;
            const inputs = [];
            if (createJobGroup.value) inputs.push(createJobGroup.value);
            if (selectedJob.value && selectedJob.value.group) inputs.push(selectedJob.value.group);

            const combined = [...new Set([...fromDB, ...inputs])].sort();
            return combined;
        });

        // Combobox State
        const showCreateGroupDropdown = ref(false);
        const showDetailGroupDropdown = ref(false);
        const focusedGroupIndex = ref(-1);

        const closeDropdown = (type) => {
            // Timeout to allow click event to register
            setTimeout(() => {
                if (type === 'create') showCreateGroupDropdown.value = false;
                if (type === 'detail') showDetailGroupDropdown.value = false;
                focusedGroupIndex.value = -1;
            }, 200);
        };

        const selectGroup = (type, group) => {
            if (type === 'create') {
                createJobGroup.value = group;
                showCreateGroupDropdown.value = false;
            } else if (type === 'detail') {
                if (selectedJob.value) selectedJob.value.group = group;
                updateJobSettings();
                showDetailGroupDropdown.value = false;
            }
            focusedGroupIndex.value = -1;
        };

        const navigateDropdown = (type, direction) => {
            const list = type === 'create' ? filteredCreateGroups.value : filteredDetailGroups.value;
            if (list.length === 0) return;

            focusedGroupIndex.value += direction;
            if (focusedGroupIndex.value < 0) focusedGroupIndex.value = list.length - 1;
            if (focusedGroupIndex.value >= list.length) focusedGroupIndex.value = 0;
        };

        const selectDropdownGroup = (type) => {
            const list = type === 'create' ? filteredCreateGroups.value : filteredDetailGroups.value;
            if (focusedGroupIndex.value >= 0 && focusedGroupIndex.value < list.length) {
                selectGroup(type, list[focusedGroupIndex.value]);
            } else {
                // Enter without selection just closes (and submits in case of Create)
                // For create, we let the wrapping @keydown.enter handle submission if dropdown not active
                // But here we need to be careful not to double submit
                if (type === 'create') createJob(); // Explicitly call create if no selection
                closeDropdown(type);
            }
        };

        const toggleDropdown = (type) => {
            if (type === 'create') {
                if (!showCreateGroupDropdown.value) {
                    // Opening: Focus input
                    showCreateGroupDropdown.value = true;
                    setTimeout(() => {
                        const el = document.querySelector('.modal-body .combobox-wrapper input');
                        if (el) el.focus();
                    }, 0);
                } else {
                    // Closing
                    showCreateGroupDropdown.value = false;
                }
            } else if (type === 'detail') {
                if (!showDetailGroupDropdown.value) {
                    // Opening: Focus input
                    showDetailGroupDropdown.value = true;
                    setTimeout(() => {
                        const el = document.querySelector('.repo-header .combobox-wrapper input');
                        if (el) el.focus();
                    }, 0);
                } else {
                    // Closing
                    showDetailGroupDropdown.value = false;
                }
            }
        };

        // Computed properties for dropdowns - FILTERING FIX
        // Only filter if the user is actively typing (input event), NOT just because the model has a value.
        // If input exactly matches a group, show all (allowing switch), otherwise filter
        const filteredCreateGroups = Vue.computed(() => {
            const input = createJobGroup.value.toLowerCase();
            if (!input) return availableGroups.value;
            if (availableGroups.value.some(g => g.toLowerCase() === input)) return availableGroups.value;
            return availableGroups.value.filter(g => g.toLowerCase().includes(input));
        });

        const filteredDetailGroups = Vue.computed(() => {
            if (!selectedJob.value) return [];
            const input = (selectedJob.value.group || '').toLowerCase();
            if (!input) return availableGroups.value;
            if (availableGroups.value.some(g => g.toLowerCase() === input)) return availableGroups.value;
            return availableGroups.value.filter(g => g.toLowerCase().includes(input));
        });

        const confirmDeleteGroup = async (groupName) => {
            console.log('Attempting to delete group:', groupName);

            // Check if group is non-empty
            const jobsInGroup = jobs.value.filter(j => j.group === groupName);

            if (jobsInGroup.length > 0) {
                // For non-empty groups, we still need a strong confirmation, but let's try to make it inline
                // If it's already in confirmingDelete, we proceed
                // Actually, dropdown deletion is tricky. I'll use a special state for it.
            }

            try {
                await fetchAPI(`/api/jobs/groups/${groupName}`, 'DELETE');
                showFlash(`Group '${groupName}' deleted`);
                await refreshJobs();
                await refreshJobGroups();
                // Clear all group related confirmation states
                Object.keys(confirmingDelete.value).forEach(key => {
                    if (key.includes(`group-drop-${groupName}`) || key.includes(`group-drop-new-${groupName}`)) {
                        delete confirmingDelete.value[key];
                    }
                });
            } catch (e) {
                console.error(e);
                showFlash(`Error deleting group: ${e.message}`, 'error');
            }
        };

        // Group jobs by 'group' field
        const groupedJobs = computed(() => {
            const groups = {};
            // Initialize groups with all known groups from DB
            jobGroups.value.forEach(g => {
                groups[g] = [];
            });

            // Sort jobs by name first
            const sortedJobs = [...filteredJobs.value].sort((a, b) => a.name.localeCompare(b.name));

            sortedJobs.forEach(job => {
                const g = job.group || 'default';
                if (!groups[g]) {
                    groups[g] = [];
                }
                groups[g].push(job);
            });

            // Sort properties so 'default' is first, others alphabetical
            const sortedGroups = {};
            Object.keys(groups).sort((a, b) => {
                if (a === 'default') return -1;
                if (b === 'default') return 1;
                return a.localeCompare(b);
            }).forEach(key => {
                sortedGroups[key] = groups[key];
            });

            return sortedGroups;
        });

        const addJobLabel = async () => {
            // Reset Error
            jobLabelError.value = '';

            if (!newJobLabelKey.value.trim() || !newJobLabelVal.value.trim()) {
                jobLabelError.value = 'Key and Value are required.';
                return;
            }
            selectedJob.value.labels[newJobLabelKey.value.trim()] = newJobLabelVal.value.trim();
            newJobLabelKey.value = '';
            newJobLabelVal.value = '';
            await updateJobSettings();
        };

        const removeJobLabel = async (key) => {
            delete selectedJob.value.labels[key];
            await updateJobSettings();
        };

        const toggleJobStatus = async (job) => {
            const originalStatus = job.status;
            const newStatus = job.status === 'running' ? 'paused' : 'running';

            // Optimistic update
            job.status = newStatus;

            try {
                await fetchAPI(`/api/jobs/${job.id}`, 'PUT', {
                    name: job.name,
                    labels: job.labels,
                    status: newStatus
                });
                // No full refresh needed, state is already updated
            } catch (e) {
                job.status = originalStatus; // Revert
                showFlash(e.message, 'error');
            }
        };

        const isJobUpdating = (job) => {
            return isUpdating.value && selectedJob.value && selectedJob.value.id === job.id;
        };

        const toggleGroupStatus = async (group) => {
            const newSimpleStatus = !group.enabled;
            // Optimistic UI update to prevent jitter
            const oldStatus = group.enabled;
            group.enabled = newSimpleStatus;

            try {
                await fetchAPI(`/api/groups/${group.id}`, 'PUT', { enabled: newSimpleStatus });

                // Valid update: Update local stats without full refresh to avoid sidebar jitter
                const jobStats = allGroupsStats.value[selectedJob.value.id];
                if (jobStats) {
                    // Re-calculate target count for this group locally
                    const groupTargetCount = getGroupTargetCount(group);
                    // If enabling: add count. If disabling: subtract count.
                    // NOTE: This is an approximation. The accurate way is to re-sum all groups.

                    let currentTotal = 0;
                    currentGroups.value.forEach(g => {
                        if (g.enabled) {
                            currentTotal += getGroupTargetCount(g);
                        }
                    });
                    jobStats.targets = currentTotal;
                }

            } catch (e) {
                // Revert on error
                group.enabled = oldStatus;
                showFlash('Failed to toggle status', 'error');
            }
        };

        const deleteJob = async (job) => {
            try {
                await fetchAPI(`/api/jobs/${job.id}`, 'DELETE');
                // Local update to avoid jitter
                jobs.value = jobs.value.filter(j => j.id !== job.id);
                delete allGroupsStats.value[job.id];
                delete confirmingDelete.value[`job-${job.id}`];

                selectedJob.value = null;
                currentView.value = 'dashboard';
                showFlash('Job deleted');
            } catch (e) { showFlash(e.message, 'error'); }
        };

        // --- Group Logic ---
        const addNewGroup = () => {
            const newGroup = {
                id: null, // Draft
                job_id: selectedJob.value.id,
                name: '',
                targets: [],
                labels: {},
                enabled: true
            };
            openGroupDetail(newGroup);
        };

        const duplicateGroup = (group) => {
            const cloned = {
                id: null, // New draft
                job_id: group.job_id,
                name: group.name ? `${group.name} (Copy)` : '',
                targets: group.targets.map(t => ({ ...t })),
                labels: { ...group.labels },
                enabled: group.enabled
            };
            openGroupDetail(cloned);
            showFlash('Group settings cloned to draft');
        };

        const addTarget = () => {
            selectedGroup.value._uiTargets.push({
                addr: '',
                enabled: true,
                labels: { instance: '' }, // Default required label
                _newKey: '',
                _newVal: '',
                _labelError: ''
            });
        };

        const removeTarget = (idx) => {
            selectedGroup.value._uiTargets.splice(idx, 1);
        };

        const addTargetLabel = (target) => {
            // Reset Error
            target._labelError = '';

            if (!target._newKey.trim() || !target._newVal.trim()) {
                target._labelError = 'Key and Value are required.';
                return;
            }
            target.labels[target._newKey.trim()] = target._newVal.trim();
            target._newKey = '';
            target._newVal = '';
        };

        const removeTargetLabel = (target, key) => {
            delete target.labels[key];
        };

        const addLabel = () => {
            // Reset Error
            groupLabelError.value = '';

            if (!newLabelKey.value.trim() || !newLabelVal.value.trim()) {
                groupLabelError.value = 'Key and Value are required.';
                return;
            }
            selectedGroup.value._labels[newLabelKey.value.trim()] = newLabelVal.value.trim();
            newLabelKey.value = ''; newLabelVal.value = '';
        };

        const saveGroup = async () => {
            // Validation
            const targets = selectedGroup.value._uiTargets.filter(t => t.addr.trim()).map(t => ({
                addr: t.addr,
                enabled: t.enabled,
                labels: t.labels
            }));

            if (targets.length === 0) { showFlash('Targets required', 'error'); return; }

            // Validation: Regex & Instance Name
            const pattern = /^(?:[a-zA-Z0-9-.]+|\[[a-fA-F0-9:]+\]):[0-9]{1,5}$/;
            for (const t of targets) {
                if (!pattern.test(t.addr)) { showFlash('Invalid address: ' + t.addr, 'error'); return; }
                if (!t.labels.instance || !t.labels.instance.trim()) {
                    showFlash('Instance is required for ' + t.addr, 'error'); return;
                }
            }

            try {
                const payload = {
                    name: selectedGroup.value.name,
                    targets: targets,
                    labels: selectedGroup.value._labels,
                    enabled: selectedGroup.value.enabled !== false
                };

                let isNew = false;
                if (selectedGroup.value.id) {
                    await fetchAPI(`/api/groups/${selectedGroup.value.id}`, 'PUT', payload);
                } else {
                    isNew = true;
                    // Create - Use the job_id from selectedGroup (which may have been changed)
                    const targetJobId = selectedGroup.value.job_id;
                    payload.job_id = targetJobId; // FIX: Include job_id in payload
                    const res = await fetchAPI(`/api/jobs/${targetJobId}/groups`, 'POST', payload);
                    selectedGroup.value.id = res.id;

                    // Update selectedJob to the target job so navigation works correctly
                    const destinationJob = jobs.value.find(j => j.id === targetJobId);
                    if (destinationJob) selectedJob.value = destinationJob;
                }

                showFlash('Changes saved successfully');
                // Auto-navigate back to Job Detail (of the target job)
                openJobDetail(selectedJob.value);

                // Smart Refresh Logic:
                // 1. Re-fetch groups for the current job to ensure list is accurate (lightweight)
                currentGroups.value = await fetchAPI(`/api/jobs/${selectedJob.value.id}/groups`);

                // 2. Update stats for THIS job locally only, to avoid full list refresh jitter
                const groups = currentGroups.value;
                let tCount = 0;
                groups.forEach(g => {
                    if (g.enabled) {
                        if (g.targets.length > 0 && typeof g.targets[0] === 'string') tCount += g.targets.length;
                        else tCount += g.targets.filter(t => t.enabled).length;
                    }
                });
                allGroupsStats.value[selectedJob.value.id] = { groups: groups.length, targets: tCount };

            } catch (e) { showFlash(e.message, 'error'); }
        };

        const deleteGroup = async (gid) => {
            if (!gid) {
                // Draft - just discard
                currentView.value = 'job_detail';
                return;
            }
            try {
                await fetchAPI(`/api/groups/${gid}`, 'DELETE');
                delete confirmingDelete.value[`group-detail-${gid}`];

                // Local update to avoid jitter
                const groupToRemove = currentGroups.value.find(g => g.id === gid);
                if (groupToRemove) {
                    // Calculate stats to remove
                    let targetsToRemove = 0;
                    if (groupToRemove.enabled) {
                        targetsToRemove = getGroupTargetCount(groupToRemove);
                    }

                    // Remove from list
                    currentGroups.value = currentGroups.value.filter(g => g.id !== gid);

                    // Update sidebar stats locally
                    const currentStats = allGroupsStats.value[selectedJob.value.id] || { groups: 0, targets: 0 };
                    currentStats.groups = Math.max(0, currentStats.groups - 1);
                    currentStats.targets = Math.max(0, currentStats.targets - targetsToRemove);
                    allGroupsStats.value[selectedJob.value.id] = currentStats; // Ensure reactivity
                }

                currentView.value = 'job_detail';
                showFlash('Group deleted');
            } catch (e) { showFlash(e.message, 'error'); }
        };

        const copyUrl = (name) => {
            const url = `${window.location.protocol}//${window.location.host}/api/sd/${name}`;
            navigator.clipboard.writeText(url);
        };




        // --- Export / Import ---
        const fileInput = ref(null);

        const exportConfig = async () => {
            const data = { jobs: [], groups: {} };
            data.jobs = jobs.value;
            for (const job of jobs.value) {
                data.groups[job.id] = await fetchAPI(`/api/jobs/${job.id}/groups`);
            }
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `http-sd-backup-${new Date().toISOString().slice(0, 10)}.json`;
            a.click();
        };

        const triggerImport = () => fileInput.value.click();

        const importConfig = async (event) => {
            const file = event.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = async (e) => {
                try {
                    const data = JSON.parse(e.target.result);
                    if (!data.jobs || !Array.isArray(data.jobs)) {
                        throw new Error("Invalid format: 'jobs' array missing");
                    }
                    confirmingRestore.value = data;
                } catch (err) {
                    showFlash('Invalid Config File: ' + err.message, 'error');
                }
                event.target.value = '';
            };
            reader.readAsText(file);
        };

        const executeRestore = async () => {
            if (!confirmingRestore.value) return;
            const data = confirmingRestore.value;
            importProgress.value = { current: 0, total: data.jobs.length, errors: [] };

            for (const job of data.jobs) {
                try {
                    let activeJob;
                    try {
                        activeJob = await fetchAPI('/api/jobs', 'POST', {
                            name: job.name,
                            status: job.status || 'running',
                            labels: job.labels || {},
                            group: job.group || 'default'
                        });
                    } catch (err) {
                        const currentJobs = await fetchAPI('/api/jobs');
                        activeJob = currentJobs.find(j => j.name === job.name);
                        if (!activeJob) throw err;
                    }

                    // Restore Groups
                    const groups = data.groups[job.id] || [];
                    for (const group of groups) {
                        await fetchAPI(`/api/jobs/${activeJob.id}/groups`, 'POST', {
                            name: group.name,
                            targets: group.targets,
                            labels: group.labels || {},
                            enabled: group.enabled !== undefined ? group.enabled : true
                        });
                    }
                } catch (err) {
                    console.error(`Error restoring job ${job.name}:`, err);
                    importProgress.value.errors.push(`${job.name}: ${err.message}`);
                }
                importProgress.value.current++;
            }

            if (importProgress.value.errors.length > 0) {
                showFlash(`Restore completed with ${importProgress.value.errors.length} errors.`, 'error');
            } else {
                showFlash('Restore Completed Successfully');
            }

            confirmingRestore.value = null;
            importProgress.value = null;
            refreshJobs();
        };

        return {
            currentView, jobs, selectedJob, selectedGroup, currentGroups,
            showCreateJobModal, createJobName, createJobGroup, newLabelKey, newLabelVal,
            flashMessage, newJobLabelKey, newJobLabelVal, isUpdating, isJobUpdating,
            availableGroups, filteredCreateGroups, filteredDetailGroups,
            showCreateGroupDropdown, showDetailGroupDropdown, focusedGroupIndex,
            closeDropdown, selectGroup, navigateDropdown, selectDropdownGroup, toggleDropdown,
            getCtxStats, getGroupTargetCount, confirmDeleteGroup,
            openJobDetail, openGroupDetail, openCreateJobModal,
            createJob, updateJobName, addJobLabel, removeJobLabel, toggleJobStatus, deleteJob, toggleGroupStatus,
            addNewGroup, duplicateGroup, addTarget, removeTarget, addLabel, saveGroup, deleteGroup,
            addTargetLabel, removeTargetLabel, parseTargetAddr,
            searchQuery, filteredJobs, groupedJobs,
            copyUrl, formatLabels, parseLabels,
            exportConfig, importConfig, triggerImport, fileInput,
            jobLabelError, groupLabelError,
            confirmingRestore, importProgress, executeRestore,
            confirmingDelete, initiateDelete, cancelDelete
        };
    }
}).mount('#app');
