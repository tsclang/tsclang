#include "runtime.h"

typedef struct { bool _done; String _result; bool _ok; String _error; } Promise_string;
extern Promise_string httpGet(String url);

typedef struct {
    int32_t _state; String _result; bool _done;
    String url;
    String _aw_0;
    Promise_string _await_0;
} fetchUrl_state;

static void fetchUrl_poll(fetchUrl_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_retain(self->url);
            self->_state = 1;
            /* fall through */
        case 1:
            self->_await_0 = httpGet(self->url);
            if (!self->_await_0._done) return;
            self->_aw_0 = self->_await_0._result;
            self->_result = tsc_string_concat(self->_aw_0, STR_LIT("!"));
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->url);
            tsc_string_release(self->_aw_0);
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    return 0;
}
