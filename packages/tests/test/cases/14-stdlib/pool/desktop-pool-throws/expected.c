#include "runtime.h"

typedef struct { int32_t id; } Slot;
typedef struct { bool ok; union { Slot * value; TscError error; }; } Result_Slot___TscError;
typedef struct { bool ok; union { int32_t value; TscError error; }; } Result_i32_TscError;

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

Result_Slot___TscError create_i32(int32_t i) {
    Slot *_pool_0 = Slot_alloc();
    if (_pool_0 == NULL) {
        return (Result_Slot___TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Slot") }};
    }
    *_pool_0 = (Slot){0};
    Slot *s = _pool_0;
    s->id = i;
    return (Result_Slot___TscError){.ok = true, .value = s};
}

static void Slot_drop(Slot *self) {
    if (self) _slot_pool_mask &= ~((uint8_t)1 << (self - _slot_pool));
}

Result_i32_TscError _tsc_main(void) {
    Result_Slot___TscError _res_1 = create_i32(1);
    if (!_res_1.ok) {
        return (Result_i32_TscError){.ok = false, .error = _res_1.error};
    }
    const Slot *a = _res_1.value;
    Result_Slot___TscError _res_2 = create_i32(2);
    if (!_res_2.ok) {
        return (Result_i32_TscError){.ok = false, .error = _res_2.error};
    }
    const Slot *b = _res_2.value;
    return (Result_i32_TscError){.ok = true, .value = (int32_t)((uint32_t)a->id + (uint32_t)b->id)};
    Slot_drop(b);
    Slot_drop(a);
}

int main(void) {
    TSC_INIT();
    Result_i32_TscError _res_3 = _tsc_main();
    if (!_res_3.ok) { tsc_panic("E409", _res_3.error.message); }
    tsc_out_i32(_res_3.value);
    tsc_out_ch('\n');
    Result_i32_TscError _unwrap_main = _tsc_main();
    if (!_unwrap_main.ok) { tsc_panic("E409", _unwrap_main.error.message); }
    return _unwrap_main.value;
}
