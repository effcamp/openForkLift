// web-push for the on-phone build: there is no server that could send a push. Reminders on the
// phone are the app's own local notifications.
const webpush = {
  generateVAPIDKeys: () => ({ publicKey: '', privateKey: '' }),
  setVapidDetails: () => {},
  async sendNotification(): Promise<never> {
    throw Object.assign(new Error('Web push is not available in the on-phone app'), { statusCode: 410 })
  },
}
export default webpush
