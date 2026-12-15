#include "runtime.h"

typedef struct { int32_t count; } Counter;
typedef struct { bool ok; union { int32_t value; TscError error; }; } Result_i32_TscError;

static Counter Counter_new(void) {
    Counter self = {0};
    self.count = 0;
    return self;
}

static void Counter_increment(Counter *self) {
    self->count = self->count + 1;
}

static int32_t Counter_get(const Counter *self) {
    return self->count;
}

static Counter _counter_pool[4];
static uint8_t _counter_pool_mask = 0;

static Counter *Counter_alloc(void) {
    for (int _i = 0; _i < 4; _i++) {
        if (!(_counter_pool_mask & ((uint8_t)1 << _i))) {
            _counter_pool_mask |= ((uint8_t)1 << _i);
            return &_counter_pool[_i];
        }
    }
    return NULL;
}

static void Counter_drop(Counter *self) {
    if (self) _counter_pool_mask &= ~((uint8_t)1 << (self - _counter_pool));
}

Result_i32_TscError _tsc_main(void) {
    Counter *_pool_0 = Counter_alloc();
    if (_pool_0 == NULL) {
        return (Result_i32_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Counter") }};
    }
    *_pool_0 = Counter_new();
    Counter *c = _pool_0;
    Counter_increment(c);
    Counter_increment(c);
    return (Result_i32_TscError){.ok = true, .value = Counter_get(c)};
    Counter_drop(c);
}

int main(void) {
    TSC_INIT();
    Result_i32_TscError _res_1 = _tsc_main();
    if (!_res_1.ok) { tsc_panic("E409", _res_1.error.message); }
    tsc_out_i32(_res_1.value);
    tsc_out_ch('\n');
    Result_i32_TscError _unwrap_main = _tsc_main();
    if (!_unwrap_main.ok) { tsc_panic("E409", _unwrap_main.error.message); }
    return _unwrap_main.value;
}
