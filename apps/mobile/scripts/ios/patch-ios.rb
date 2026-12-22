# iPhone 工程是 CI 现场生成的，原生改动只能在这里补进去。要在 cap add ios 之后、cap sync 之前跑。
require "xcodeproj"
require "fileutils"

app_dir = File.expand_path("../../ios/App/App", __dir__)
project_path = File.expand_path("../../ios/App/App.xcodeproj", __dir__)
abort("没找到 iPhone 工程，先跑 cap add ios") unless Dir.exist?(app_dir)

sources = %w[KeyboardAccessoryRemover.swift MainViewController.swift]
sources.each { |name| FileUtils.cp(File.join(__dir__, name), File.join(app_dir, name)) }

project = Xcodeproj::Project.open(project_path)
target = project.targets.find { |candidate| candidate.name == "App" }
abort("工程里没有 App 这个 target") unless target
group = project.main_group.find_subpath("App", false) || project.main_group
sources.each do |name|
  next if group.files.any? { |file| file.path == name }
  target.add_file_references([group.new_reference(name)])
end
project.save

# 换不上就停下：悄悄没打上补丁的包，装到手机上才看得出来
storyboard = File.join(app_dir, "Base.lproj", "Main.storyboard")
xml = File.read(storyboard)
abort("Main.storyboard 里没找到要换的类，Capacitor 的模板变了") unless xml.include?('customClass="CAPBridgeViewController"')
xml = xml.sub('customClass="CAPBridgeViewController"', 'customClass="MainViewController"')
File.write(storyboard, xml.sub('customModule="Capacitor"', 'customModule="App"'))

puts "iPhone 工程已打补丁"
