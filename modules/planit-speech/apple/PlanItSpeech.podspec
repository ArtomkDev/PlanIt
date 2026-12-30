Pod::Spec.new do |s|
  s.name = 'PlanItSpeech'
  s.version = '1.0.0'
  s.summary = 'PlanIt assistant dictation'
  s.homepage = 'https://planitflow.com'
  s.license = { :type => 'Proprietary' }
  s.author = 'PlanIt'
  s.source = { :git => 'https://github.com/ArtomkDev/PlanIt.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Speech', 'AVFoundation'
  s.source_files = '*.swift'
end
