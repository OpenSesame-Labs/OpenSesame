# One isolated account and a fresh in-memory Rodauth database per fixture.
require 'json'
require 'uri'
require 'sequel'
require 'rodauth'

DB = Sequel.sqlite
DB.create_table(:accounts) do
  primary_key :id
  String :email, null: false, unique: true
  String :password_hash, null: false
end
DB.create_table(:account_password_reset_keys) do
  foreign_key :id, :accounts, primary_key: true
  String :key, null: false
  DateTime :deadline, null: false
  DateTime :email_last_sent, default: Sequel::CURRENT_TIMESTAMP
end
email = 'person@example.test'
outbox = []
auth = Rodauth.lib(json: :only) do
  db DB
  set_deadline_values? true
  domain "example.test"
  base_url "https://example.test"
  already_logged_in { raise "unexpected session" }
  enable :login, :create_account, :reset_password
  account_password_hash_column :password_hash
  hmac_secret SecureRandom.hex(32)
  send_reset_password_email { outbox << reset_password_email_link }
end

STDOUT.sync = true
STDIN.each_line do |line|
  op, value, password = JSON.parse(line)
  response = case op
             when 'init'
               auth.create_account(login: email, password: value)
               true
             when 'issue'
               auth.reset_password_request(login: email)
               URI.decode_www_form(URI(outbox.shift).query).to_h.fetch('key')
             when 'valid'
               auth.internal_request_eval { !!account_from_reset_password_key(value) }
             when 'reset'
               auth.reset_password(reset_password_key: value, password: password)
               true
             when 'login'
               auth.valid_login_and_password?(login: email, password: value)
             end
  puts JSON.generate(response)
end
