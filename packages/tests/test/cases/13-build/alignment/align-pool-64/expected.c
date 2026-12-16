#include "runtime.h"

typedef struct __attribute__((aligned(64))) { int32_t x; int32_t y; int32_t z; int32_t w; } DmaBuf;

static DmaBuf _dmabuf_pool[4];
static uint8_t _dmabuf_pool_mask = 0;

static DmaBuf *DmaBuf_alloc(void) {
    for (int _i = 0; _i < 4; _i++) {
        if (!(_dmabuf_pool_mask & ((uint8_t)1 << _i))) {
            _dmabuf_pool_mask |= ((uint8_t)1 << _i);
            return &_dmabuf_pool[_i];
        }
    }
    return NULL;
}

int main(void) {
    TSC_INIT();
    TscError _catch_err_0 = {0};
    DmaBuf *_pool_1 = DmaBuf_alloc();
    if (_pool_1 == NULL) {
        _catch_err_0 = (TscError){ .message = STR_LIT("pool exhausted: DmaBuf") };
        goto _catch_0;
    }
    *_pool_1 = (DmaBuf){0};
    DmaBuf *a = _pool_1;
    DmaBuf *_pool_2 = DmaBuf_alloc();
    if (_pool_2 == NULL) {
        _catch_err_0 = (TscError){ .message = STR_LIT("pool exhausted: DmaBuf") };
        goto _catch_0;
    }
    *_pool_2 = (DmaBuf){0};
    DmaBuf *b = _pool_2;
    a->x = 1;
    b->x = 2;
    tsc_out_i32((int32_t)((uint32_t)a->x + (uint32_t)b->x));
    tsc_out_ch('\n');
    goto _catch_end_0;
    _catch_0:
    tsc_out_str("pool full\n");
    _catch_end_0:;
    return 0;
}
