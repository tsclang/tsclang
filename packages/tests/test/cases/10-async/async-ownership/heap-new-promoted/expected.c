#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t value; String tag; } HNode;

typedef struct {
    int32_t _state; int32_t _result; bool _done;
    int32_t tag;
    HNode * h;
} mk_state;
static void HNode_free(HNode *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

static void mk_poll(mk_state *self) {
    switch (self->_state) {
        case 0:
            HNode *_heap_0 = (HNode *)tsc_malloc(sizeof(HNode));
            *_heap_0 = (HNode){0};
            if (self->h != NULL) { HNode_free(self->h); tsc_free(self->h); }
            self->h = _heap_0;
            self->h->value = self->tag;
            self->_result = self->h->value;
            goto _cleanup;
        _cleanup:
            if (self->h != NULL) {
                HNode_free(self->h); tsc_free(self->h);
            }
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; mk_state _await_0; } main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (mk_state){0};
            self->_await_0.tag = 7;
            self->_state = 1;
            /* fall through */
        case 1:
            mk_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            int32_t r = self->_await_0._result;
            String _tmp_1 = tsc_string_format("%d", r);
            tsc_out_string(_tmp_1);
            tsc_out_ch('\n');
            tsc_string_release(_tmp_1);
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    main_state _main_sm = {0};
    while (!_main_sm._done) {
        main_poll(&_main_sm);
    }
    return 0;
}
