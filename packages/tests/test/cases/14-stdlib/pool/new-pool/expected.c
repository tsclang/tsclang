#include "runtime.h"

typedef struct { int32_t x; } Particle;
typedef struct { bool has_value; Particle *value; int _pool_idx; } opt_ref_Particle;
typedef struct { bool ok; union { opt_ref_Particle value; TscError error; }; } Result_opt_ref_Particle_TscError;

static Particle _particle_pool[4];
static uint8_t _particle_pool_mask = 0;

static opt_ref_Particle Particle_alloc(void) {
    for (int _i = 0; _i < 4; _i++) {
        if (!(_particle_pool_mask & ((uint8_t)1 << _i))) {
            _particle_pool_mask |= ((uint8_t)1 << _i);
            return (opt_ref_Particle){true, &_particle_pool[_i], _i};
        }
    }
    return (opt_ref_Particle){false, NULL, -1};
}

Result_opt_ref_Particle_TscError make(void) {
    opt_ref_Particle _pool_0 = Particle_alloc();
    if (!_pool_0.has_value) {
        return (Result_opt_ref_Particle_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Particle") }};
    }
    opt_ref_Particle p = _pool_0;
    p.value->x = 10;
    return (Result_opt_ref_Particle_TscError){.ok = true, .value = p};
}

static void Result_opt_ref_Particle_TscError_free(Result_opt_ref_Particle_TscError *r) {
    if (!r->ok) {
        tsc_string_release(r->error.message);
    }
}

int main(void) {
    TSC_INIT();
    Result_opt_ref_Particle_TscError _res_1 = make();
    if (_res_1.ok) {
        opt_ref_Particle r = _res_1.value;
        tsc_out_i32((int32_t)(r.value->x));
        tsc_out_ch('\n');
    } else {
        (void)_res_1.error;
        tsc_out_str("full\n");
    }
    Result_opt_ref_Particle_TscError_free(&_res_1);
    return 0;
}
