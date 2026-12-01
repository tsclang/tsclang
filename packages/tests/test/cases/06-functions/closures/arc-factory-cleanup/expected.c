#include "runtime.h"

typedef struct { tsc_env_hdr _hdr; double n; } _nested_0_env;

static void _nested_0_env_destroy(void *_env) {
    _nested_0_env *env = (_nested_0_env *)_env;
}

typedef struct { tsc_env_hdr _hdr; _nested_0_env *_outer; } _closure_1_env;

static void _closure_1_destroy(void *_env) {
    _closure_1_env *env = (_closure_1_env *)_env;
    tsc_env_release(env->_outer);
}

static double _closure_1_fn(_closure_1_env *env, double x) {
    return x + env->_outer->n;
}

tsc_closure makeAdder_f64(double n) {
    _nested_0_env *env = tsc_malloc(sizeof(_nested_0_env));
    *env = (_nested_0_env){._hdr = {._refcount = 1, ._destroy = _nested_0_env_destroy}};
    env->n = n;
    tsc_env_retain(env);
    _closure_1_env *_lambda_env_1 = tsc_malloc(sizeof(_closure_1_env));
    *_lambda_env_1 = (_closure_1_env){._hdr = {._refcount = 1, ._destroy = _closure_1_destroy}, ._outer = env};
    tsc_closure _ret_0 = (tsc_closure){.env = _lambda_env_1, .fn = (void*)_closure_1_fn};
    tsc_env_release(env);
    return _ret_0;
}

int main(void) {
    TSC_INIT();
    tsc_closure add5 = makeAdder_f64(5);
    tsc_closure add10 = makeAdder_f64(10);
    tsc_out_f64((double)(((double (*)(void *, double))add5.fn)(add5.env, 3)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(((double (*)(void *, double))add10.fn)(add10.env, 3)));
    tsc_out_ch('\n');
    tsc_env_release(add10.env);
    tsc_env_release(add5.env);
    return 0;
}
