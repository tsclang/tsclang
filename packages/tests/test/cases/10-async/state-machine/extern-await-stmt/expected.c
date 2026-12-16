#include "runtime.h"

typedef struct { bool _done; } Promise_void;
extern Promise_void ping(void);

typedef struct { int32_t _state; bool _done; Promise_void _await_0; } heartbeat_state;

static void heartbeat_poll(heartbeat_state *self) {
    switch (self->_state) {
        case 0:
            self->_state = 1;
            /* fall through */
        case 1:
            self->_await_0 = ping();
            if (!self->_await_0._done) return;
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    return 0;
}
