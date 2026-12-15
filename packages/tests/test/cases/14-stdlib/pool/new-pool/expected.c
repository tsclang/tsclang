#include "runtime.h"

typedef struct { int32_t x; } Particle;
typedef struct { bool ok; union { Particle * value; TscError error; }; } Result_Particle___TscError;

static Particle _particle_pool[4];
static uint8_t _particle_pool_mask = 0;

static Particle *Particle_alloc(void) {
    for (int _i = 0; _i < 4; _i++) {
        if (!(_particle_pool_mask & ((uint8_t)1 << _i))) {
            _particle_pool_mask |= ((uint8_t)1 << _i);
            return &_particle_pool[_i];
        }
    }
    return NULL;
}

Result_Particle___TscError make(void) {
    Particle *_pool_0 = Particle_alloc();
    if (_pool_0 == NULL) {
        return (Result_Particle___TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Particle") }};
    }
    *_pool_0 = (Particle){0};
    Particle *p = _pool_0;
    p->x = 10;
    return (Result_Particle___TscError){.ok = true, .value = p};
}

static void Result_Particle___TscError_free(Result_Particle___TscError *r) {
    if (!r->ok) {
        tsc_string_release(r->error.message);
    }
}

int main(void) {
    TSC_INIT();
    Result_Particle___TscError _res_1 = make();
    if (_res_1.ok) {
        Particle * r = _res_1.value;
        tsc_out_i32((int32_t)(r->x));
        tsc_out_ch('\n');
    } else {
        (void)_res_1.error;
        tsc_out_str("full\n");
    }
    Result_Particle___TscError_free(&_res_1);
    return 0;
}
