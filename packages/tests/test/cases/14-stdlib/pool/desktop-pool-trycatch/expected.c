#include "runtime.h"

typedef struct { int32_t id; } Slot;

static Slot _slot_pool[2];
static uint8_t _slot_pool_mask = 0;

static Slot *Slot_alloc(void) {
    for (int _i = 0; _i < 2; _i++) {
        if (!(_slot_pool_mask & ((uint8_t)1 << _i))) {
            _slot_pool_mask |= ((uint8_t)1 << _i);
            return &_slot_pool[_i];
        }
    }
    return NULL;
}

static void Slot_drop(Slot *self) {
    if (self) _slot_pool_mask &= ~((uint8_t)1 << (self - _slot_pool));
}

int32_t _tsc_main(void) {
    int32_t count = 0;
    for (int32_t i = 0; i < 5; i = i + 1) {
        TscError _catch_err_0 = {0};
    Slot *_pool_1 = Slot_alloc();
    if (_pool_1 == NULL) {
        _catch_err_0 = (TscError){ .message = STR_LIT("pool exhausted: Slot") };
        goto _catch_0;
    }
    *_pool_1 = (Slot){0};
        Slot *s = _pool_1;
        s->id = i;
        count = (int32_t)((uint32_t)count + (uint32_t)s->id);
        goto _catch_end_0;
        _catch_0:
        count = count + 100;
        _catch_end_0:;
        Slot_drop(s);
    }
    return count;
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(_tsc_main());
    tsc_out_ch('\n');
    return _tsc_main();
}
