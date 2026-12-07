Pod::Spec.new do |s|
  s.name           = 'ReedSpeech'
  s.version        = '1.0.0'
  s.summary        = 'On-device transcription for Reed'
  s.description    = 'Transcribes saved Reed clips with Apple SpeechAnalyzer on supported iPhones.'
  s.author         = 'Ooof Labs'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Speech', 'AVFoundation'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
