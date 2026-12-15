#include "runtime.h"

typedef struct { String name; } Gem;
typedef struct { bool ok; union { int _dummy; TscError error; }; } Result_void_TscError;

static Gem Gem_new(String n) {
    Gem self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static Gem _gem_pool[4];
static uint8_t _gem_pool_mask = 0;

static Gem *Gem_alloc(void) {
    for (int _i = 0; _i < 4; _i++) {
        if (!(_gem_pool_mask & ((uint8_t)1 << _i))) {
            _gem_pool_mask |= ((uint8_t)1 << _i);
            return &_gem_pool[_i];
        }
    }
    return NULL;
}

static void Gem_free(Gem *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

static void Gem_drop(Gem *self) {
    if (self) { Gem_free(self); _gem_pool_mask &= ~((uint8_t)1 << (self - _gem_pool)); }
}

Result_void_TscError make(void) {
    String _arg_0 = tsc_string_concat(STR_LIT("ge"), STR_LIT("m"));
    Gem *_pool_1 = Gem_alloc();
    if (_pool_1 == NULL) {
        tsc_string_release(_arg_0);
        return (Result_void_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Gem") }};
    }
    *_pool_1 = Gem_new(_arg_0);
    Gem *g = _pool_1;
    tsc_string_release(_arg_0);
    tsc_out_string(g->name);
    tsc_out_ch('\n');
    Gem_drop(g);
    return (Result_void_TscError){.ok = true};
}

static void Result_void_TscError_free(Result_void_TscError *r) {
    if (!r->ok) {
        tsc_string_release(r->error.message);
    }
}

void _tsc_main(void) {
    Result_void_TscError _res_2 = make();
    if (!_res_2.ok) {
        (void)_res_2.error;
        tsc_out_str("pool full\n");
    }
    Result_void_TscError_free(&_res_2);
    (void)printf("strings=%u\n", (unsigned)tsc_debug_live_strings());
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
