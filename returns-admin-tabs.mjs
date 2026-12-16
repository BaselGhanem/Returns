const tabs = [...document.querySelectorAll('.admin-tabs [role="tab"]')];
const panels = tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')));
const aliases = {adminFirebaseNote:'returns-system',allocationMaintenanceCard:'returns-system',salesTemplateTitle:'returns-import',mappingUserDirectory:'userManagementCard'};

function indexFromHash() {
    const hash = location.hash.slice(1);
    const index = panels.findIndex(panel => panel.id === (aliases[hash] || hash));
    return Math.max(0,index);
}

function select(index,{focus=false,history=false}={}) {
    tabs.forEach((tab,i) => {
        tab.tabIndex = i === index ? 0 : -1;
        tab.setAttribute('aria-selected',String(i === index));
        panels[i].hidden = i !== index;
        if (i !== index) panels[i].querySelectorAll('.admin-note[open]').forEach(note => note.open = false);
    });
    if (history && location.hash !== '#' + panels[index].id) {
        window.history.pushState(null,'','#'+panels[index].id);
    }
    if (focus) tabs[index].focus();
}
tabs.forEach((tab,index) => {
    tab.addEventListener('click',() => select(index,{history:true}));
    tab.addEventListener('keydown',event => {
        const next = {ArrowLeft:(index+1)%tabs.length,ArrowRight:(index+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[event.key];
        if (next === undefined) return;
        event.preventDefault();
        select(next,{focus:true,history:true});
    });
});
window.addEventListener('hashchange',() => select(indexFromHash()));
window.addEventListener('popstate',() => select(indexFromHash()));
const notes = document.querySelectorAll('.admin-note');
document.addEventListener('click',event => {
    notes.forEach(note => { if (!note.contains(event.target)) note.open = false; });
});
document.addEventListener('keydown',event => {
    if (event.key !== 'Escape') return;
    notes.forEach(note => {
        if (note.open && note.contains(document.activeElement)) {
            note.open = false;
            note.querySelector('summary').focus();
        }
    });
});
if (tabs.length) select(indexFromHash());
