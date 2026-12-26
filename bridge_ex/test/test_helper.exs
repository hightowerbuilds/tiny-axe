{:ok, _} = Application.ensure_all_started(:inets)
# GitHub's machines can take a moment.
ExUnit.start(assert_receive_timeout: 2000)
