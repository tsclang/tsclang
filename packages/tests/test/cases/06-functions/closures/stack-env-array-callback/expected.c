#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

typedef struct { tsc_env_hdr _hdr; int32_t sum; } _nested_0_env;

static void _nested_0_env_destroy(void *_env) {
    _nested_0_env *env = (_nested_0_env *)_env;
}

typedef struct { tsc_env_hdr _hdr; _nested_0_env *_outer; } _closure_1_env;

static void _closure_1_destroy(void *_env) {
    _closure_1_env *env = (_closure_1_env *)_env;
    tsc_env_release(env->_outer);
}

static void _closure_1_fn(_closure_1_env *env, int32_t x) {
    env->_outer->sum = (int32_t)((uint32_t)env->_outer->sum + (uint32_t)x);
}

static _closure_1_env *_tsc_cb_env_1;
static void _closure_1_adapter(int32_t _p0) {
    _closure_1_fn(_tsc_cb_env_1, _p0);
}

void probe(void) {
    _nested_0_env *env = tsc_malloc(sizeof(_nested_0_env));
    *env = (_nested_0_env){._hdr = {._refcount = 1, ._destroy = _nested_0_env_destroy}};
    int32_t _lit_0[] = {1, 2, 3};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    Array_i32 xs = {.data = _d_1, .length = 3, .capacity = 3};
    env->sum = 0;
    (void)printf("a0=%u\n", (unsigned)tsc_debug_total_allocs());
    tsc_env_retain(env);
    _closure_1_env _cb_env_1 = (_closure_1_env){._hdr = {._refcount = 1, ._destroy = _closure_1_destroy}, ._outer = env};
    _tsc_cb_env_1 = &_cb_env_1;
    tsc_array_foreach_i32(xs, _closure_1_adapter);
    _closure_1_destroy(&_cb_env_1);
    (void)printf("a1=%u\n", (unsigned)tsc_debug_total_allocs());
    tsc_out_i32(env->sum);
    tsc_out_ch('\n');
    tsc_array_free_i32(&xs);
    tsc_env_release(env);
}

int main(void) {
    TSC_INIT();
    probe();
    return 0;
}
