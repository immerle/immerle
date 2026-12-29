const { withMainActivity } = require('@expo/config-plugins');
const { mergeContents } = require('@expo/config-plugins/build/utils/generateCode');

// React Native only tells JS about a light/dark switch from
// Activity.onConfigurationChanged, and a new activity never gets that call. So
// a switch made while the app ran without its activity (playback keeps it
// alive, the media controls can start it) was never seen, and the "system"
// theme stayed on the old scheme until the next switch. Hand React Native the
// current configuration on every resume: it only emits a change when the
// scheme differs from the last one it sent.
module.exports = function withThemeResync(config) {
  return withMainActivity(config, (config) => {
    config.modResults.contents = mergeContents({
      tag: 'immerle-theme-resync',
      src: config.modResults.contents,
      newSrc: [
        '  override fun onResume() {',
        '    super.onResume()',
        '    reactActivityDelegate.onConfigurationChanged(resources.configuration)',
        '  }',
      ].join('\n'),
      anchor: /class MainActivity : ReactActivity\(\) \{/,
      offset: 1,
      comment: '//',
    }).contents;
    return config;
  });
};
