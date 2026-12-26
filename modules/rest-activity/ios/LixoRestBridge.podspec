Pod::Spec.new do |s|
  s.name           = 'LixoRestBridge'
  s.version        = '1.0.0'
  s.summary        = 'Bridge to the rest timer Live Activity'
  s.author         = 'Lixo'
  s.homepage       = 'https://github.com/mejtyas/Lixo'
  s.license        = 'MIT'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files   = '**/*.{h,m,swift}'
end
