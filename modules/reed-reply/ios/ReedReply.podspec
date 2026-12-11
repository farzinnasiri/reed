Pod::Spec.new do |s|
  s.name           = 'ReedReply'
  s.version        = '1.0.0'
  s.summary        = 'Replying to Reed from a notification'
  s.description    = 'Sends a reply typed into a notification without opening the app.'
  s.author         = 'Ooof Labs'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoNotifications'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
