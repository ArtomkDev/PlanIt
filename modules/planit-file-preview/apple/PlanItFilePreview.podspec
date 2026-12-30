Pod::Spec.new do |s|
  s.name = 'PlanItFilePreview'
  s.version = '1.0.0'
  s.summary = 'Quick Look previews of local PlanIt attachments'
  s.homepage = 'https://planitflow.com'
  s.license = { :type => 'Proprietary' }
  s.author = 'PlanIt'
  s.source = { :git => 'https://github.com/ArtomkDev/PlanIt.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'QuickLook'
  s.source_files = '*.swift'
end
