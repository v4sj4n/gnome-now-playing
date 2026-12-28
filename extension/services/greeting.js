/** Use local time, with the login name as a fallback for an unset account name. */
export function greeting(hour, realName, login) {
    const name = realName?.trim();
    const salutation = hour < 12 ? 'Good morning' : hour < 18 ? 'Good day' : 'Good evening';
    return `${salutation}, ${name && name !== 'Unknown' ? name : login}`;
}
